"""Checks of the visit store and the summary e-mail in server.py. No speech model is loaded and no real mail is sent.

Run with: python test_server.py
"""
import email, json, os, socket, tempfile, threading, unittest, urllib.error, urllib.request
from email import policy

import server


class FakeSmtp(threading.Thread):
    """A mail server on 127.0.0.1 that takes one connection and keeps what the client sent. It offers no encryption."""

    def __init__(self):
        super().__init__(daemon=True)
        self.sock = socket.create_server(("127.0.0.1", 0))
        self.port = self.sock.getsockname()[1]
        self.commands, self.data = [], b""
        self.start()

    def run(self):
        con, _ = self.sock.accept()
        with con, con.makefile("rwb") as f:
            def say(line):
                f.write(line.encode() + b"\r\n")
                f.flush()

            say("220 fake")
            for raw in iter(f.readline, b""):
                cmd = raw.decode("ascii", "replace").strip()
                self.commands.append(cmd)
                if cmd.upper() == "DATA":
                    say("354 go on")
                    for part in iter(f.readline, b".\r\n"):
                        self.data += part
                say("221 bye" if cmd.upper() == "QUIT" else "250 ok")
                if cmd.upper() == "QUIT":
                    break
        self.sock.close()

    def message(self):
        self.join(5)
        return email.message_from_bytes(self.data, policy=policy.default)


VISIT = {"staff": "[Asistent 1]", "pacient": 14, "data": "2026-12-16", "start": "10:00", "end": "10:45", "durata": 45,
         "tip": "rutina", "loc": "Sânmartin", "km": 12, "insotitor": None}
TABLES = [{"title": "Pe fiecare membru al echipei", "head": ["Cine", "Vizite"], "rows": [["[Asistent 1]", 2], ['<img src=x onerror="x()">', 1]]}]


class ServerTest(unittest.TestCase):
    def start(self, **mail):
        folder = tempfile.TemporaryDirectory()
        self.srv = server.serve(0, os.path.join(folder.name, "visits.db"), {**server.mail_settings({}), **mail})
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()
        self.addCleanup(folder.cleanup)
        self.addCleanup(self.srv.server_close)
        self.addCleanup(self.srv.shutdown)

    def call(self, method, path, body=None, headers=None):
        data = body if isinstance(body, (bytes, type(None))) else json.dumps(body).encode()
        req = urllib.request.Request(f"http://127.0.0.1:{self.srv.server_port}{path}", data=data, method=method, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                return r.status, json.loads(r.read())
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read())

    def test_a_visit_is_kept_listed_and_deleted(self):
        self.start()
        status, made = self.call("POST", "/visits", VISIT)
        self.assertEqual(status, 201)
        status, got = self.call("GET", "/visits")
        self.assertEqual(got["visits"], [{"id": made["id"], **VISIT}])  # the same values and types, and nothing more
        self.assertEqual(self.call("DELETE", f"/visits/{made['id']}")[0], 200)
        self.assertEqual(self.call("GET", "/visits")[1]["visits"], [])
        self.assertEqual(self.call("DELETE", f"/visits/{made['id']}")[0], 404)

    def test_only_form_fields_in_valid_shapes_are_kept(self):
        self.start()
        bad = [{**VISIT, "sentence": "Am fost la pacientul 14, i-am administrat morfină."}, {**VISIT, "staff": None}, {**VISIT, "data": "16.12.2026"},
               {**VISIT, "start": "25:99"}, {**VISIT, "durata": 5000}, {**VISIT, "durata": True}, {**VISIT, "loc": "x" * 81},
               {**VISIT, "insotitor": "a\nb"}, [VISIT], "text", b"null"]
        for rec in bad:
            self.assertEqual(self.call("POST", "/visits", rec)[0], 400, rec)
        self.assertEqual(self.call("POST", "/visits", b"{not json")[0], 400)
        self.assertEqual(self.call("POST", "/visits", b"[" * 100000)[0], 400)
        self.assertEqual(self.call("GET", "/visits")[1]["visits"], [])
        self.assertEqual(self.call("POST", "/visits", {"staff": "A", "data": "2026-12-16", "pacient": "nou"})[0], 201)  # a new patient has no number yet

    def test_other_websites_are_refused(self):
        self.start()
        for headers in ({"Origin": "http://example.com"}, {"Sec-Fetch-Site": "cross-site"}, {"Host": "example.com"}):
            self.assertEqual(self.call("POST", "/visits", VISIT, headers)[0], 403, headers)
            self.assertEqual(self.call("GET", "/visits", None, headers)[0], 403, headers)
            self.assertEqual(self.call("DELETE", "/visits/1", None, headers)[0], 403, headers)
            self.assertEqual(self.call("POST", "/mail", {}, headers)[0], 403, headers)

    def test_a_named_proxy_host_is_let_in_and_no_other(self):
        self.start()
        self.srv.also = {"laptop.example.ts.net"}
        ours = {"Host": "laptop.example.ts.net", "Origin": "https://laptop.example.ts.net", "Sec-Fetch-Site": "same-origin"}
        self.assertEqual(self.call("GET", "/visits", None, ours)[0], 200)
        self.assertEqual(self.call("GET", "/visits", None, {**ours, "Host": "other.example.ts.net"})[0], 403)
        self.assertEqual(self.call("GET", "/visits", None, {**ours, "Origin": "https://evil.example"})[0], 403)

    def test_mail_is_off_until_set_up(self):
        self.assertFalse(server.mail_settings({})["ready"])
        self.assertFalse(server.mail_settings({"O3_SMTP_HOST": "smtp.example.com", "O3_SMTP_USER": "a@example.com"})["ready"])  # no recipient
        on = server.mail_settings({"O3_SMTP_HOST": "smtp.example.com", "O3_SMTP_USER": "a@example.com", "O3_MAIL_TO": "b@example.com"})
        self.assertEqual((on["ready"], on["sender"], on["port"]), (True, "a@example.com", 587))
        self.start()
        self.assertEqual(self.call("GET", "/health")[1]["mail_to"], None)
        self.assertEqual(self.call("POST", "/mail", {"month": "2026-12", "note": "", "tables": TABLES})[0], 503)

    def test_the_summary_goes_to_the_fixed_address(self):
        fake = FakeSmtp()
        self.start(host="127.0.0.1", port=fake.port, sender="o3@example.com", to="birou@example.com", ready=True)
        self.assertEqual(self.call("GET", "/health")[1]["mail_to"], "birou@example.com")
        status, _ = self.call("POST", "/mail", {"month": "2026-12", "note": "Date de exercițiu.", "tables": TABLES})
        self.assertEqual(status, 200)
        msg = fake.message()
        self.assertEqual((msg["To"], msg["From"], msg["Subject"]), ("birou@example.com", "o3@example.com", "Rezumat vizite 2026-12"))
        self.assertIn("rcpt to:<birou@example.com>", [c.lower() for c in fake.commands])
        text, page = msg.get_body(("plain",)).get_content(), msg.get_body(("html",)).get_content()
        self.assertIn("Date de exercițiu.", text)
        self.assertIn("[Asistent 1] | 2", text)
        self.assertIn("&lt;img src=x", page)  # what a person typed into a field stays text in the mail program
        self.assertNotIn("<img", page)

    def test_a_summary_that_is_not_one_is_refused(self):
        fake = FakeSmtp()
        self.start(host="127.0.0.1", port=fake.port, sender="o3@example.com", to="birou@example.com", ready=True)
        good = {"month": "2026-12", "note": "", "tables": TABLES}
        bad = [{**good, "month": "2026-12\r\nBcc: x@example.com"}, {**good, "to": "x@example.com"}, {**good, "tables": []}, {**good, "tables": "x"},
               {**good, "tables": [{**TABLES[0], "rows": [["x" * 81]]}]}, {**good, "tables": [{**TABLES[0], "rows": [[{"a": 1}]]}]}, {**good, "note": "x" * 201}]
        for body in bad:
            self.assertEqual(self.call("POST", "/mail", body)[0], 400, body)
        self.assertEqual(fake.commands, [])  # nothing reached the mail server

    def test_the_password_is_not_sent_without_encryption(self):
        fake = FakeSmtp()
        self.start(host="127.0.0.1", port=fake.port, sender="o3@example.com", to="birou@example.com", ready=True, user="o3@example.com", password="secret")
        self.assertEqual(self.call("POST", "/mail", {"month": "", "note": "", "tables": TABLES})[0], 502)
        fake.join(5)
        self.assertFalse([c for c in fake.commands if c.upper().startswith(("AUTH", "MAIL", "DATA"))], fake.commands)

    def test_a_mail_server_that_is_not_there(self):
        gone = socket.create_server(("127.0.0.1", 0))
        port = gone.getsockname()[1]
        gone.close()
        self.start(host="127.0.0.1", port=port, sender="o3@example.com", to="birou@example.com", ready=True)
        self.assertEqual(self.call("POST", "/mail", {"month": "2026-12", "note": "", "tables": TABLES})[0], 502)


if __name__ == "__main__":
    unittest.main(verbosity=2)
