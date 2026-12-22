"""Private-network access must fail closed, including before and after pairing."""
import ipaddress
import json
import re
import shutil
import ssl
import subprocess
import tempfile
import threading
import unittest
from http.client import HTTPConnection, HTTPSConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from cota.__main__ import Handler
from cota.lan import LanServer, Pairing, interface
from cota.store import Workspace


class PairingTests(unittest.TestCase):
    def test_limit_to_private_ipv4_networks(self):
        for value in ["0.0.0.0/0","192.168.1.1/8","10.0.0.255/24","127.0.0.1/8","8.8.8.8/24","::1"]:
            with self.assertRaises(ValueError):
                interface(value)
        self.assertEqual(str(interface("192.168.3.15/24").network),"192.168.3.0/24")

    def test_single_use_expiration_and_attempt_limit(self):
        p = Pairing()
        with patch("cota.lan.time.monotonic",return_value=10):
            first = p.issue()
            for _ in range(5):
                self.assertIsNone(p.redeem("wrong"))
            self.assertIsNone(p.redeem(first))
            second = p.issue()
            token = p.redeem(second)
            self.assertIsNotNone(token)
            self.assertTrue(p.valid(token))
            self.assertIsNone(p.redeem(second))
            third = p.issue()
        with patch("cota.lan.time.monotonic",return_value=400):
            self.assertIsNone(p.redeem(third))
        with patch("cota.lan.time.monotonic",return_value=44000):
            self.assertFalse(p.valid(token))
            self.assertEqual(p.count(),0)


@unittest.skipUnless(shutil.which("openssl"),"OpenSSL is needed for ephemeral test certificates")
class NetworkTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        cert, key = root/"cert.pem",root/"key.pem"
        config = root/"cert.conf"
        config.write_text("[req]\ndistinguished_name=subject\nx509_extensions=ext\nprompt=no\n"
                          "[subject]\nCN=localhost\n[ext]\nsubjectAltName=IP:127.0.0.1\n")
        subprocess.run(["openssl","req","-config",str(config),"-x509","-newkey","rsa:2048","-nodes",
                        "-days","1","-keyout",str(key),"-out",str(cert)],capture_output=True,check=True)
        key.chmod(0o600)
        self.ctx=ssl.create_default_context(cafile=str(cert))
        self.local=ThreadingHTTPServer(("127.0.0.1",0),Handler)
        self.remote=LanServer(ipaddress.IPv4Interface("127.0.0.1/8"),0,Handler,cert,key)
        self.local.lan=self.remote
        self.local.workspace=self.remote.workspace=Workspace(root/"data")
        self.local.workspace.create("Private project",["Test"])
        for server in [self.local,self.remote]:
            server.queue=None
            thread=threading.Thread(target=server.serve_forever,args=(.02,))
            thread.start()
            self.addCleanup(server.server_close)
            self.addCleanup(thread.join)
            self.addCleanup(server.shutdown)

    def call(self,path,body=None,local=False,**headers):
        server=self.local if local else self.remote
        port=server.server_port
        if local:
            conn=HTTPConnection("127.0.0.1",port,timeout=4)
        else:
            conn=HTTPSConnection("127.0.0.1",port,timeout=4,context=self.ctx)
        if body is not None:
            scheme="http" if local else "https"
            headers.setdefault("Origin",f"{scheme}://127.0.0.1:{port}")
            headers.setdefault("Content-Type","application/x-www-form-urlencoded")
        try:
            conn.request("GET" if body is None else "POST",path,body,headers)
            res=conn.getresponse()
            return res.status,res.headers,res.read().decode()
        finally:
            conn.close()

    def test_denies_cross_origin_unpaired_and_off_subnet(self):
        self.assertFalse(self.remote.verify_request(None,("10.0.0.1",4918)))
        self.assertEqual(self.call("/api/projects")[0],401)
        self.assertEqual(self.call("/api/image?id=1")[0],401)
        self.assertEqual(self.call("/api/train","{}")[0],401)
        self.assertEqual(self.call("/","",Origin="https://invalid.test")[0],400)
        self.assertEqual(self.call("/",Host="invalid.test")[0],400)
        self.assertEqual(self.call("/lan/issue","",True,Origin="null")[0],400)
        self.assertEqual(self.call("/lan/issue","",True,Origin="")[0],400)
        status,headers,page=self.call("/")
        self.assertEqual(status,200)
        self.assertIn("Pair this device",page)
        self.assertNotIn("Private project",page)
        self.assertEqual(headers["Cache-Control"],"no-store")
        self.assertEqual(headers["Referrer-Policy"],"same-origin")

    def test_pairing_view_access_and_revocation(self):
        status,headers,body=self.call("/lan/issue","",True)
        self.assertEqual(status,200)
        self.assertEqual(headers["Cache-Control"],"no-store")
        self.assertEqual(headers["Referrer-Policy"],"same-origin")
        self.assertIn(self.remote.fingerprint,body)
        form="code="+re.search(r"<output>([0-9]{8})</output>",body)[1]
        status,headers,_=self.call("/lan/join",form)
        self.assertEqual(status,303)
        cookie=headers["Set-Cookie"]
        self.assertIn("Secure; HttpOnly; SameSite=Strict; Path=/",cookie)
        cookie=cookie.split(";")[0]
        self.assertEqual(self.call("/lan/join",form)[0],403)
        self.assertEqual(self.call("/lan/issue","",Cookie=cookie)[0],403)
        self.assertEqual(self.call("/lan/revoke","",Cookie=cookie)[0],403)
        self.assertEqual(self.call("/api/sample","{}",Cookie=cookie)[0],400)
        self.assertEqual(self.call("/api/sample","{}",Cookie=cookie,Origin="")[0],400)
        self.assertTrue(json.loads(self.call("/api/session",Cookie=cookie)[2])["lan"])
        self.assertIn("Private project",self.call("/api/projects",Cookie=cookie)[2])
        # A paired device can use the accounts on the computer but not change them.
        trusted={"Cookie":cookie,"X-Cota":"1"}
        with patch("cota.colab.executable",return_value=None):
            self.assertEqual(json.loads(self.call("/api/colab-account",'{"action":"status"}',**trusted)[2]),
                             {"status":"missing"})
            for path,data in (("colab-account",'{"action":"start"}'),("connections","{}"),("quit","{}")):
                status,_,body=self.call("/api/"+path,data,**trusted)
                self.assertEqual((status,"on its own computer" in body),(400,True),path)
        self.assertEqual(self.call("/api/connections",Cookie=cookie)[0],400)
        self.assertEqual(self.call("/lan/revoke","",True)[0],200)
        self.assertEqual(self.call("/api/projects",Cookie=cookie)[0],401)
