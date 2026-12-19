"""Local server for the O3 practice build: speech-to-text, the saved visits and the summary e-mail.

Audio is transcribed on this computer with Whisper. Neither the audio nor the text is saved or sent anywhere.
Saved visits go to visits.db next to this file: the form fields only, never the sentence.
The summary e-mail is off until the O3_SMTP_* and O3_MAIL_* environment variables are set (see README.md).

Run:     .venv\\Scripts\\python server.py --open
Options: --model large-v3-turbo | large-v3 | medium | <folder>   --device auto | cuda | cpu   --port 8765   --db <file>
Check:   .venv\\Scripts\\python server.py --check <audio file>    prints the text and the time it took
Tests:   python test_server.py                                    the visit store and the e-mail, no speech model needed
"""
import argparse, glob, html, importlib.util, io, json, os, re, smtplib, sqlite3, ssl, sys, threading, time, urllib.parse, webbrowser
from contextlib import closing
from email.message import EmailMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
STATIC = {"/": "index.html", "/index.html": "index.html", "/extract.js": "extract.js", "/config.js": "config.js"}
TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8"}
MAX_BYTES = 20 * 1024 * 1024  # a spoken sentence is well under 1 MB
MAX_JSON = 512 * 1024  # a visit is a few hundred bytes, a month's summary a few thousand
MAX_HINT = 400
LOCK = threading.Lock()  # one transcription at a time


def add_cuda_dlls():
    """CTranslate2 needs the CUDA 12 and cuDNN 9 libraries. Use the ones a PyTorch or nvidia-* pip install brought."""
    dirs = []
    spec = importlib.util.find_spec("torch")
    if spec and spec.submodule_search_locations:
        dirs.append(os.path.join(spec.submodule_search_locations[0], "lib"))
    for p in sys.path:
        dirs += glob.glob(os.path.join(p, "nvidia", "*", "bin"))
    for d in dirs:
        if os.path.isdir(d):
            os.environ["PATH"] = d + os.pathsep + os.environ["PATH"]
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(d)


def load(name, device="auto"):
    """Returns (model, device). With device "auto" a missing or unusable GPU falls back to the processor."""
    import numpy as np
    from faster_whisper import WhisperModel

    local = os.path.join(HERE, "models", name)
    if os.path.isdir(local):
        name = local
    if device in ("auto", "cuda"):
        try:
            add_cuda_dlls()
            model = WhisperModel(name, device="cuda", compute_type="int8")
            list(model.transcribe(np.zeros(16000, dtype=np.float32), language="ro")[0])  # missing libraries only show on first use
            return model, "cuda"
        except Exception as e:
            if device == "cuda":
                raise
            print(f"No usable GPU ({type(e).__name__}: {e}). Using the processor, which is slower.", flush=True)
    return WhisperModel(name, device="cpu", compute_type="int8", cpu_threads=max(1, (os.cpu_count() or 2) // 2)), "cpu"


def transcribe(model, audio, hint=None):
    """audio: a path or file-like object in any format FFmpeg reads. Returns (text, seconds of audio).

    The voice filter drops silence, so an empty recording gives empty text instead of an invented sentence.
    hint: words the recogniser should expect, such as the localities on the form.
    """
    with LOCK:
        segments, info = model.transcribe(audio, language="ro", beam_size=5, condition_on_previous_text=False,
                                          vad_filter=True, initial_prompt=hint or None)
        return " ".join(s.text.strip() for s in segments).strip(), info.duration


# ---- Saved visits. These fields are all a visit can hold: a request with anything else is refused,
# ---- so the sentence that was said cannot end up in the database by mistake.
def _text(pattern):
    rx = re.compile(pattern)
    return lambda v: isinstance(v, str) and rx.fullmatch(v) is not None


def _number(top):
    return lambda v: isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v <= top


_short = _text(r"[^\x00-\x1f\x7f]{1,80}")
_clock = _text(r"([01]\d|2[0-3]):[0-5]\d")
FIELDS = {"staff": _short, "pacient": lambda v: _number(99999)(v) or _short(v), "data": _text(r"\d{4}-\d{2}-\d{2}"), "start": _clock,
          "end": _clock, "durata": _number(1440), "tip": _short, "loc": _short, "km": _number(5000), "insotitor": _short}
COLS = ", ".join(f'"{k}"' for k in FIELDS)  # quoted: "end" is an SQL word


def clean(rec):
    """A visit as the page sent it. Returns it with every field present, or None when it is not acceptable."""
    if not isinstance(rec, dict) or set(rec) - set(FIELDS) or rec.get("staff") is None or rec.get("data") is None:
        return None
    if any(v is not None and not FIELDS[k](v) for k, v in rec.items()):
        return None
    return {k: rec.get(k) for k in FIELDS}


def db(path):
    con = sqlite3.connect(path)
    con.row_factory = sqlite3.Row
    return con


def init_db(path):
    with closing(db(path)) as con, con:
        con.execute(f"CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY, {COLS})")


# ---- The summary e-mail. Off until it is set up. The recipient is fixed here, the page cannot choose one.
def mail_settings(env=os.environ):
    s = {"host": env.get("O3_SMTP_HOST", ""), "port": int(env.get("O3_SMTP_PORT") or 587), "user": env.get("O3_SMTP_USER", ""),
         "password": env.get("O3_SMTP_PASSWORD", ""), "to": env.get("O3_MAIL_TO", "")}
    s["sender"] = env.get("O3_MAIL_FROM") or s["user"]
    s["ready"] = bool(s["host"] and s["sender"] and s["to"])
    return s


def tables_ok(tables):
    """The summary as the page shows it: a few tables of short cells. Checked because it leaves this computer."""
    def cell(c):
        return isinstance(c, (str, int, float)) and not isinstance(c, bool) and len(str(c)) <= 80

    def row(r):
        return isinstance(r, list) and len(r) <= 12 and all(cell(c) for c in r)

    return isinstance(tables, list) and 1 <= len(tables) <= 4 and all(
        isinstance(t, dict) and set(t) == {"title", "head", "rows"} and cell(t["title"]) and row(t["head"])
        and isinstance(t["rows"], list) and len(t["rows"]) <= 2000 and all(row(r) for r in t["rows"]) for t in tables)


def summary_mail(cfg, month, note, tables):
    """The message: the tables as plain text, and as an HTML table for mail programs that show one."""
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = cfg["sender"], cfg["to"], f"Rezumat vizite {month}".strip()
    line = lambda r: " | ".join(str(c) for c in r)
    text = "\n\n".join([note] + ["\n".join([str(t["title"]), line(t["head"])] + [line(r) for r in t["rows"]]) for t in tables])
    msg.set_content(text, cte="quoted-printable")  # 7-bit on the wire: not every mail server takes 8-bit bodies
    esc = lambda c: html.escape(str(c))
    tr = lambda r, tag: "<tr>" + "".join(f'<{tag} style="border:1px solid #ccc;padding:4px 8px;text-align:left">{esc(c)}</{tag}>' for c in r) + "</tr>"
    msg.add_alternative(f"<p>{esc(note)}</p>" + "".join(
        f'<h3>{esc(t["title"])}</h3><table style="border-collapse:collapse">{tr(t["head"], "th")}{"".join(tr(r, "td") for r in t["rows"])}</table>'
        for t in tables), subtype="html", cte="quoted-printable")
    return msg


def send(cfg, msg):
    """One message over SMTP. The password only travels on an encrypted connection whose certificate was checked."""
    # shortcut: STARTTLS only (port 587); a mail server that wants TLS from the first byte (port 465) needs smtplib.SMTP_SSL here.
    with smtplib.SMTP(cfg["host"], cfg["port"], timeout=20) as s:
        s.ehlo()
        secure = s.has_extn("starttls")
        if secure:
            s.starttls(context=ssl.create_default_context())
            s.ehlo()
        if cfg["user"]:
            if not secure:
                raise smtplib.SMTPException("the mail server offers no encryption, so the password was not sent")
            s.login(cfg["user"], cfg["password"])
        s.send_message(msg)


class Refused(Exception):
    """An error reply: Refused(status, message)."""


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):  # no request log: nothing that was said is ever printed
        pass

    def reply(self, code, body, ctype="application/json; charset=utf-8"):
        data = body if isinstance(body, bytes) else json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        self.wfile.write(data)

    def local(self):
        """Only this computer's own page may call. Refuses other websites and DNS rebinding."""
        ok = {f"127.0.0.1:{self.server.server_port}", f"localhost:{self.server.server_port}", *self.server.also}
        origin = self.headers.get("Origin")
        return (self.headers.get("Host") in ok and (origin is None or origin.split("://", 1)[-1] in ok)
                and self.headers.get("Sec-Fetch-Site", "none") in ("none", "same-origin"))

    def route(self, routes):
        """Runs the handler for this path. Shared by every method: the caller check and the error replies."""
        if not self.local():
            return self.reply(403, {"error": "forbidden"})
        path = self.path.split("?", 1)[0]
        try:
            for pattern, fn in routes:
                m = re.fullmatch(pattern, path)
                if m:
                    return fn(*m.groups())
            self.reply(404, {"error": "not found"})
        except Refused as e:
            self.reply(e.args[0], {"error": e.args[1]})
        except sqlite3.Error as e:  # the page keeps the form when a save fails, so nothing is lost
            print(f"{time.strftime('%H:%M:%S')}  the visits file could not be used ({type(e).__name__}: {e})", flush=True)
            self.reply(500, {"error": "the visits file could not be used"})

    def do_GET(self):
        self.route([("/health", self.health), ("/visits", self.visits), (".*", self.static)])

    def do_POST(self):
        self.route([("/transcribe", self.transcribe), ("/visits", self.add_visit), ("/mail", self.mail)])

    def do_DELETE(self):
        self.route([(r"/visits/(\d{1,15})", self.delete_visit)])

    def body(self, limit):
        try:
            size = int(self.headers.get("Content-Length", ""))
        except ValueError:
            raise Refused(411, "length required")
        if size <= 0 or size > limit:
            raise Refused(413 if size > 0 else 400, "body missing or too large")
        return self.rfile.read(size)

    def json_body(self):
        try:
            return json.loads(self.body(MAX_JSON))
        except (ValueError, RecursionError):
            raise Refused(400, "not JSON")

    def health(self):
        mail = self.server.mail
        self.reply(200, {"model": self.server.model_name, "device": self.server.device, "mail_to": mail["to"] if mail["ready"] else None})

    def static(self):
        name = STATIC.get(self.path.split("?", 1)[0])
        if not name:
            raise Refused(404, "not found")
        with open(os.path.join(HERE, name), "rb") as f:
            self.reply(200, f.read(), TYPES[os.path.splitext(name)[1]])

    def transcribe(self):
        audio = self.body(MAX_BYTES)
        hint = urllib.parse.unquote(self.headers.get("X-Hint", ""))[:MAX_HINT]
        hint = "".join(c for c in hint if c.isprintable())
        started = time.perf_counter()
        try:
            text, seconds = transcribe(self.server.model, io.BytesIO(audio), hint)
        except Exception as e:
            print(f"{time.strftime('%H:%M:%S')}  could not read the audio ({type(e).__name__})", flush=True)
            raise Refused(400, "could not read the audio")
        took = time.perf_counter() - started
        print(f"{time.strftime('%H:%M:%S')}  {seconds:.1f} s of audio transcribed in {took:.1f} s", flush=True)
        self.reply(200, {"text": text, "seconds": round(took, 2), "audio": round(seconds, 1)})

    def visits(self):
        with closing(db(self.server.db)) as con:
            self.reply(200, {"visits": [dict(r) for r in con.execute("SELECT * FROM visits ORDER BY id")]})

    def add_visit(self):
        rec = clean(self.json_body())
        if rec is None:
            raise Refused(400, "not a visit record")
        with closing(db(self.server.db)) as con, con:
            new = con.execute(f"INSERT INTO visits ({COLS}) VALUES ({', '.join('?' * len(FIELDS))})", list(rec.values())).lastrowid
        self.reply(201, {"id": new})

    def delete_visit(self, visit_id):
        with closing(db(self.server.db)) as con, con:
            gone = con.execute("DELETE FROM visits WHERE id = ?", (int(visit_id),)).rowcount
        self.reply(200 if gone else 404, {"deleted": gone})

    def mail(self):
        cfg = self.server.mail
        if not cfg["ready"]:
            raise Refused(503, "e-mail is not set up")
        b = self.json_body()
        if not (isinstance(b, dict) and set(b) == {"month", "note", "tables"} and isinstance(b["month"], str)
                and re.fullmatch(r"(\d{4}-\d{2})?", b["month"]) and isinstance(b["note"], str) and len(b["note"]) <= 200 and tables_ok(b["tables"])):
            raise Refused(400, "not a summary")
        try:
            send(cfg, summary_mail(cfg, b["month"], b["note"], b["tables"]))
        except (OSError, smtplib.SMTPException) as e:  # the reason goes to this window, never the content
            print(f"{time.strftime('%H:%M:%S')}  e-mail not sent ({type(e).__name__}: {e})", flush=True)
            raise Refused(502, "the e-mail could not be sent")
        print(f"{time.strftime('%H:%M:%S')}  summary e-mail sent to {cfg['to']}", flush=True)
        self.reply(200, {"sent": True})


class Server(ThreadingHTTPServer):
    allow_reuse_address = os.name != "nt"  # on Windows reuse would let a second copy start on the same port without an error


def serve(port, db_path, mail, model=None, model_name="", device="", also=()):
    """A server ready to run. Without a model everything works except /transcribe, which is what the tests use."""
    init_db(db_path)
    srv = Server(("127.0.0.1", port), Handler)
    srv.db, srv.mail, srv.model, srv.model_name, srv.device = db_path, mail, model, model_name, device
    srv.also = set(also)  # extra names the page may be reached under, e.g. through a private HTTPS proxy on this computer
    return srv


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="Local server for the O3 practice build.")
    ap.add_argument("--model", default="large-v3-turbo", help="a faster-whisper model name, or a folder under models/")
    ap.add_argument("--device", default="auto", choices=["auto", "cuda", "cpu"])
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--db", default=os.path.join(HERE, "visits.db"), help="the file that holds the saved visits")
    ap.add_argument("--also-host", action="append", default=[], metavar="NAME",
                    help="one more host name the page is served under by a proxy on this computer (repeatable)")
    ap.add_argument("--open", action="store_true", help="open the page in the browser once the model is loaded")
    ap.add_argument("--check", metavar="AUDIO", help="transcribe one file, print the result and exit")
    a = ap.parse_args()

    print(f"Loading {a.model} ...", flush=True)
    started = time.perf_counter()
    model, device = load(a.model, a.device)
    print(f"Ready on {device} in {time.perf_counter() - started:.0f} s.", flush=True)
    if a.check:
        started = time.perf_counter()
        text, seconds = transcribe(model, a.check)
        print(f"{seconds:.1f} s of audio in {time.perf_counter() - started:.1f} s: {text!r}")
        return
    mail = mail_settings()
    srv = serve(a.port, a.db, mail, model, a.model, device, a.also_host)
    print(f"Visits are kept in {a.db}", flush=True)
    print(f"Summary e-mail: {'on, to ' + mail['to'] if mail['ready'] else 'off (not set up, see README.md)'}", flush=True)
    url = f"http://127.0.0.1:{a.port}"
    print(f"Open {url}   (Ctrl+C or closing this window stops it)", flush=True)
    if a.open:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
