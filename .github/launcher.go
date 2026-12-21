// Build with package_release.py. The release includes the complete Studio archive.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"
)

//go:embed studio.zip
var bundle []byte
var wheel, checksum, version string
var mu sync.Mutex
var state = "Preparing Cota"

func status(s string) { mu.Lock(); state = s; mu.Unlock() }
func must(e error) {
	if e != nil {
		panic(e)
	}
}
func write(f *zip.File, path string) {
	must(os.MkdirAll(filepath.Dir(path), 0700))
	r, e := f.Open()
	must(e)
	defer r.Close()
	out, e := os.OpenFile(path, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0700)
	must(e)
	_, e = io.Copy(out, r)
	out.Close()
	must(e)
}
func unpack(b []byte, dir string, uv bool) {
	z, e := zip.NewReader(bytes.NewReader(b), int64(len(b)))
	must(e)
	for _, f := range z.File {
		_, name, ok := strings.Cut(f.Name, "/")
		if !ok || !filepath.IsLocal(name) || f.FileInfo().IsDir() {
			continue
		}
		if uv {
			if name == "scripts/uv" || name == "scripts/uv.exe" {
				write(f, filepath.Join(dir, filepath.Base(name)))
				return
			}
			continue
		}
		write(f, filepath.Join(dir, name))
	}
	if uv {
		panic("Missing uv executable")
	}
}
func command(dir string, log *os.File, program string, args ...string) *exec.Cmd {
	c := exec.Command(program, args...)
	c.Dir = dir
	c.Stdout = log
	c.Stderr = log
	return c
}
func ready() bool {
	client := http.Client{Timeout: time.Second}
	r, e := client.Get("http://127.0.0.1:4918/api/session")
	if e != nil {
		return false
	}
	defer r.Body.Close()
	b, _ := io.ReadAll(io.LimitReader(r.Body, 4096))
	return bytes.Contains(b, []byte("\"authenticated\"")) && bytes.Contains(b, []byte("\"colabCli\""))
}
func install(root string) {
	defer func() {
		if err := recover(); err != nil {
			status("Installation interrupted. Check your connection, disk space and " + root + "/setup.log, then reopen Cota.")
		}
	}()
	if ready() {
		status("ready")
		return
	}
	must(os.MkdirAll(root, 0700))
	log, e := os.OpenFile(filepath.Join(root, "setup.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	must(e)
	defer log.Close()
	dir := filepath.Join(root, version)
	uv := filepath.Join(dir, "uv")
	python := filepath.Join(dir, ".venv", "bin", "python")
	if runtime.GOOS == "windows" {
		uv += ".exe"
		python = filepath.Join(dir, ".venv", "Scripts", "python.exe")
	}
	marker := filepath.Join(dir, "installed")
	if _, e := os.Stat(marker); e != nil {
		status("1 / 4 · Unpacking Cota and verifying the installer")
		unpack(bundle, dir, false)
		client := http.Client{Timeout: 5 * time.Minute}
		r, e := client.Get(wheel)
		must(e)
		defer r.Body.Close()
		b, e := io.ReadAll(io.LimitReader(r.Body, 80<<20))
		must(e)
		if fmt.Sprintf("%x", sha256.Sum256(b)) != checksum {
			panic("Invalid installer checksum")
		}
		unpack(b, dir, true)
		status("2 / 4 · Setting up Python 3.12")
		must(command(dir, log, uv, "venv", "--clear", "--python", "3.12", ".venv").Run())
		status("3 / 4 · Installing YOLO and PyTorch. This may take several minutes.")
		args := []string{"pip", "install", "--python", python, "-r", "requirements.txt"}
		if runtime.GOOS != "darwin" {
			args = append(args, "--torch-backend", "cpu")
		}
		must(command(dir, log, uv, args...).Run())
		status("4 / 4 · Setting up Google Colab")
		if command(dir, log, uv, "pip", "install", "--python", python, "google-colab-cli==0.8.0").Run() != nil {
			fmt.Fprintln(log, "Optional CLI unavailable. Use the notebook.")
		}
		must(os.WriteFile(marker, []byte(version), 0600))
	}
	status("Opening your workspace")
	os.Setenv("PATH", filepath.Dir(python)+string(os.PathListSeparator)+os.Getenv("PATH"))
	c := command(dir, log, python, "-m", "cota", "--data", filepath.Join(root, "data"))
	must(c.Start())
	for i := 0; i < 100; i++ {
		if ready() {
			status("ready")
			return
		}
		time.Sleep(300 * time.Millisecond)
	}
	panic("Service unavailable")
}
func main() {
	root, e := os.UserHomeDir()
	must(e)
	root = filepath.Join(root, ".cota-studio")
	listener, e := net.Listen("tcp4", "127.0.0.1:0")
	must(e)
	var id [20]byte
	_, e = rand.Read(id[:])
	must(e)
	path := fmt.Sprintf("/%x/", id)
	host := listener.Addr().String()
	url := "http://" + host + path
	var once sync.Once
	server := http.Server{ReadHeaderTimeout: 5 * time.Second}
	server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || !strings.HasPrefix(r.URL.Path, path) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Frame-Options", "DENY")
		if r.URL.Path == path+"status" {
			mu.Lock()
			s := state
			mu.Unlock()
			fmt.Fprint(w, s)
			if s == "ready" {
				once.Do(func() { time.AfterFunc(3*time.Second, func() { server.Close() }) })
			}
			return
		}
		fmt.Fprint(w, `<!doctype html><meta charset="utf-8"><title>Cota · Setup</title><style>body{margin:0;background:#f3f5fa;color:#131724;font:17px system-ui;display:grid;place-items:center;height:100vh}main{width:min(460px,75vw);padding:40px;border-radius:20px;background:white}b{color:#2540ee}h1{font-size:38px;letter-spacing:-2px}progress{width:100%;accent-color:#2540ee}small{color:#55637e}</style><main><b>⊡ Cota / 1.0</b><h1>Computer vision studio</h1><progress></progress><p>Preparing Cota…</p><small>Keep this tab open. Your projects stay on this computer.</small></main><script>setInterval(async()=>{let s=await(await fetch('status')).text();if(s==='ready')location.replace('http://127.0.0.1:4918/');else document.querySelector('p').textContent=s},750)</script>`)
	})
	go install(root)
	switch runtime.GOOS {
	case "darwin":
		exec.Command("open", url).Start()
	case "windows":
		exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	default:
		exec.Command("xdg-open", url).Start()
	}
	time.AfterFunc(45*time.Minute, func() { server.Close() })
	server.Serve(listener)
}
