"""A small local bridge: browser -> completion API -> inspectable token trace.

Run `python server.py`, then open http://127.0.0.1:8787.
The demo needs no dependencies, account, or model. Live mode needs
FORKLIGHT_MODEL and an OpenAI-compatible /v1/completions endpoint.
"""

import argparse
from dataclasses import dataclass
import json
import math
import mimetypes
import os
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


ROOT = Path(__file__).resolve().parent / "web"
MAX_BODY = 65_536
MAX_RESPONSE = 4 * 1024 * 1024


class RequestError(Exception):
    """An error we can show without leaking upstream headers or credentials."""

    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


@dataclass(frozen=True)
class Config:
    model: str = ""
    base_url: str = "http://127.0.0.1:8080/v1"
    api_key: str = ""

    @classmethod
    def from_env(cls):
        base = os.getenv("FORKLIGHT_BASE_URL", cls.base_url).rstrip("/")
        url = urlsplit(base)
        if url.scheme not in ("http", "https") or not url.hostname:
            raise ValueError("FORKLIGHT_BASE_URL must be an http(s) URL.")
        if url.username or url.password or url.query or url.fragment:
            raise ValueError("Put credentials in FORKLIGHT_API_KEY, not the base URL.")
        return cls(os.getenv("FORKLIGHT_MODEL", "").strip(), base,
                   os.getenv("FORKLIGHT_API_KEY", ""))


def validate_request(data):
    if not isinstance(data, dict):
        raise RequestError(400, "Expected a JSON object.")
    prompt = data.get("prompt")
    if not isinstance(prompt, str) or not prompt or len(prompt) > 16_384:
        raise RequestError(400, "Prompt must contain 1 to 16384 characters.")
    max_tokens = data.get("max_tokens", 64)
    temperature = data.get("temperature", 0.8)
    seed = data.get("seed", 42)
    if type(max_tokens) is not int or not 1 <= max_tokens <= 128:
        raise RequestError(400, "max_tokens must be an integer from 1 to 128.")
    if type(temperature) not in (int, float) or not 0 <= temperature <= 2:
        raise RequestError(400, "temperature must be a number from 0 to 2.")
    if type(seed) is not int or not 0 <= seed <= 2**31 - 1:
        raise RequestError(400, "seed must be an integer from 0 to 2147483647.")
    return dict(prompt=prompt, max_tokens=max_tokens, temperature=temperature, seed=seed)


def logprob(value, nullable=False):
    if value is None and nullable:
        return None
    if type(value) not in (int, float) or not math.isfinite(value) or not -1e6 <= value <= 0:
        raise ValueError("Expected a finite, nonpositive log probability.")
    return value


def short_text(value, limit):
    # Match JavaScript's string-length limits, including two-unit emoji.
    return isinstance(value, str) and len(value.encode("utf-16-le")) <= 2 * limit


def token_text(item):
    text = item["token"]
    if not short_text(text, 8192) or "\ufffd" in text:
        raise ValueError("Token text is incomplete or invalid.")
    raw = item.get("bytes")
    # A split UTF-8 character cannot safely be forced as an independent string.
    if raw is not None:
        if not isinstance(raw, list) or any(type(x) is not int for x in raw):
            raise ValueError("Invalid token bytes.")
        if bytes(raw).decode("utf-8") != text:
            raise ValueError("Token bytes do not round-trip.")
    return text


def candidates(items):
    if items is None:
        items = []
    if not isinstance(items, list) or len(items) > 32:
        raise ValueError("Invalid candidate list.")
    unique = {}
    for item in items:
        text = token_text(item)
        if text:
            value = logprob(item["logprob"])
            # Token IDs can decode to the same string. Keep one observed score;
            # summing them would invent a probability for text-level branching.
            unique[text] = max(value, unique.get(text, value))
    return [{"text": text, "logprob": value}
            for text, value in sorted(unique.items(), key=lambda pair: pair[1], reverse=True)]


def normalize_response(data, seed, model):
    try:
        choice = data["choices"][0]
        text = choice["text"]
        if not short_text(text, 65536):
            raise ValueError("Missing completion text.")
        probs = choice.get("logprobs")
        if not text and choice.get("finish_reason") == "stop":
            tokens = []  # An immediate end-of-sequence is a valid completion.
        elif isinstance(probs, dict) and isinstance(probs.get("content"), list):
            tokens = []
            for item in probs["content"]:
                piece = token_text(item)
                if not piece:
                    continue
                tokens.append({"text": piece,
                               "logprob": logprob(item.get("logprob"), nullable=True),
                               "alternatives": candidates(item.get("top_logprobs"))})
        else:
            pieces = probs["tokens"]
            values = probs["token_logprobs"]
            tops = probs["top_logprobs"]
            if not all(isinstance(x, list) for x in (pieces, values, tops)):
                raise ValueError("Missing token arrays.")
            if not len(pieces) == len(values) == len(tops):
                raise ValueError("Token array lengths differ.")
            tokens = []
            for piece, value, top in zip(pieces, values, tops):
                piece = token_text({"token": piece})
                if not piece:
                    continue
                if top is not None and not isinstance(top, dict):
                    raise ValueError("Invalid candidate map.")
                alternatives = candidates([{"token": key, "logprob": val}
                                           for key, val in (top or {}).items()])
                tokens.append({"text": piece,
                               "logprob": logprob(value, nullable=True),
                               "alternatives": alternatives})
        # Some servers include an empty EOS token. It has no text to intervene on.
        tokens = [token for token in tokens if token["text"]]
        if len(tokens) > 2048:
            raise ValueError("Too many tokens.")
        # Never let the UI fork from an invented or silently truncated prefix.
        if "".join(token["text"] for token in tokens) != text:
            raise ValueError("Token trace does not reconstruct the completion.")
        returned_model = data.get("model", model)
        if not short_text(returned_model, 256) or not returned_model:
            raise ValueError("Invalid model name.")
        finish_reason = choice.get("finish_reason")
        if finish_reason is not None and not short_text(finish_reason, 64):
            raise ValueError("Invalid finish reason.")
        return dict(text=text, tokens=tokens, model=returned_model, seed=seed,
                    finish_reason=finish_reason, source="live")
    except (KeyError, IndexError, TypeError, ValueError, AttributeError):
        raise RequestError(502, "The model returned an unsupported token trace. Use a "
                           "completions endpoint with logprobs and complete UTF-8 tokens.") from None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Do not forward an API key to a redirect target.


def complete(config, data):
    params = validate_request(data)
    if not config.model:
        raise RequestError(503, "Live mode is not configured. Set FORKLIGHT_MODEL and restart.")
    payload = dict(params, model=config.model, logprobs=5, stream=False, echo=False)
    headers = {"Content-Type": "application/json", "Accept": "application/json"}
    if config.api_key:
        headers["Authorization"] = "Bearer " + config.api_key
    request = Request(config.base_url.rstrip("/") + "/completions",
                      data=json.dumps(payload).encode("utf-8"), headers=headers)
    try:
        with build_opener(NoRedirect()).open(request, timeout=60) as response:
            raw = response.read(MAX_RESPONSE + 1)
        if len(raw) > MAX_RESPONSE:
            raise RequestError(502, "The model response exceeded the 4 MiB limit.")
        data = json.loads(raw)
    except HTTPError as exc:
        if exc.code in (401, 403):
            message = "Model authentication failed. Check FORKLIGHT_API_KEY on the server."
        elif exc.code == 429:
            message = "The model is rate limited. Try again later."
        else:
            message = "The model rejected the request. Check its /v1/completions support."
        raise RequestError(502, message) from None
    except (URLError, TimeoutError, OSError):
        raise RequestError(502, "Cannot reach the model. Check the server URL and model process.") from None
    except (ValueError, UnicodeError):
        raise RequestError(502, "The model returned invalid JSON.") from None
    return normalize_response(data, params["seed"], config.model)


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(10)

    def local_request(self):
        port = self.server.server_address[1]
        hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}
        if self.headers.get("Host") not in hosts:
            raise RequestError(403, "Use the local server address.")
        origin = self.headers.get("Origin")
        if origin and origin not in {"http://" + host for host in hosts}:
            raise RequestError(403, "Cross-origin requests are not allowed.")
        if self.headers.get("Sec-Fetch-Site") == "cross-site":
            raise RequestError(403, "Cross-site requests are not allowed.")

    def send_bytes(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def send_json(self, status, data):
        self.send_bytes(status, json.dumps(data, ensure_ascii=False).encode("utf-8"),
                        "application/json; charset=utf-8")

    def do_GET(self):
        try:
            self.local_request()
            path = unquote(urlsplit(self.path).path, errors="strict")
            if path == "/api/config":
                config = self.server.config
                self.send_json(200, dict(live=bool(config.model), model=config.model,
                                         provider="completions"))
                return
            root = self.server.root.resolve()
            target = (root / (path.lstrip("/") or "index.html")).resolve()
            try:
                relative = target.relative_to(root)
            except ValueError:
                raise RequestError(404, "Not found.") from None
            if any(part.startswith(".") for part in relative.parts) or not target.is_file():
                raise RequestError(404, "Not found.")
            mime = {".js": "text/javascript", ".css": "text/css", ".html": "text/html"}
            content_type = mime.get(target.suffix) or mimetypes.guess_type(target.name)[0]
            self.send_bytes(200, target.read_bytes(), content_type or "application/octet-stream")
        except RequestError as exc:
            self.send_json(exc.status, {"error": str(exc)})
        except (ValueError, OSError):
            self.send_json(404, {"error": "Not found."})

    do_HEAD = do_GET

    def do_POST(self):
        try:
            self.local_request()
            if self.path != "/api/complete":
                raise RequestError(404, "Not found.")
            if self.headers.get_content_type() != "application/json":
                raise RequestError(415, "Use application/json.")
            if self.headers.get("Transfer-Encoding"):
                raise RequestError(400, "Transfer-Encoding is not supported.")
            try:
                size = int(self.headers.get("Content-Length", "0"))
            except ValueError:
                raise RequestError(400, "Invalid Content-Length.") from None
            if not 0 < size <= MAX_BODY:
                raise RequestError(413, "Request must contain at most 64 KiB of JSON.")
            try:
                data = json.loads(self.rfile.read(size))
            except (ValueError, UnicodeError):
                raise RequestError(400, "Invalid JSON.") from None
            self.send_json(200, complete(self.server.config, data))
        except RequestError as exc:
            self.send_json(exc.status, {"error": str(exc)})
        except TimeoutError:
            self.send_json(408, {"error": "Request timed out."})

    def log_message(self, format, *args):
        # Do not print prompts, API URLs, credentials, or user-controlled headers.
        pass


def make_server(port=8787, config=None, root=ROOT):
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    server.config = config if config is not None else Config.from_env()
    server.root = Path(root)
    return server


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8787)
    args = parser.parse_args()
    with make_server(args.port) as server:
        print(f"Forklight: http://127.0.0.1:{server.server_port}", flush=True)
        print("Live model configured." if server.config.model else "Offline demo mode.", flush=True)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            pass
