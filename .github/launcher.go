// Build with package_release.py. The release includes the complete Studio archive.
package main

import (
	"archive/zip"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	_ "embed"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

//go:embed studio.zip
var bundle []byte
var wheel, checksum, version string

// A build for tests sets another port, so it never touches a running studio.
var port = "4918"
var mu sync.Mutex
var state = "Preparing Cota…"

// A problem is a message the person can act on. Any other failure points to the log.
type problem string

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
	// Only Windows has this field. CREATE_NO_WINDOW keeps a console from opening for every tool.
	attr := &syscall.SysProcAttr{}
	if flags := reflect.ValueOf(attr).Elem().FieldByName("CreationFlags"); flags.IsValid() {
		flags.SetUint(0x08000000)
	}
	c.SysProcAttr = attr
	return c
}
func browse(url string) {
	switch runtime.GOOS {
	case "darwin":
		exec.Command("open", url).Start()
	case "windows":
		exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
	default:
		exec.Command("xdg-open", url).Start()
	}
}

// running returns the version of the Cota that answers on this computer, if any.
func running() (string, bool) {
	client := http.Client{Timeout: 2 * time.Second}
	r, e := client.Get("http://127.0.0.1:" + port + "/api/session")
	if e != nil {
		return "", false
	}
	defer r.Body.Close()
	var session struct {
		Version       string
		Authenticated bool
		ColabCli      *bool
	}
	e = json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&session)
	return session.Version, e == nil && session.Authenticated && session.ColabCli != nil
}
func number(version string) []int {
	parts := []int{}
	for _, part := range strings.Split(version, ".") {
		n, _ := strconv.Atoi(part)
		parts = append(parts, n)
	}
	return parts
}

// replace closes an earlier Cota, because every version uses the same port and the same projects.
func replace() {
	earlier, ok := running()
	if !ok {
		if c, e := net.DialTimeout("tcp4", "127.0.0.1:"+port, time.Second); e == nil {
			c.Close()
			panic(problem("Another program is using port " + port + ". Close it, then open Cota again."))
		}
		return
	}
	status("Closing Cota " + earlier)
	request, e := http.NewRequest("POST", "http://127.0.0.1:"+port+"/api/quit", strings.NewReader("{}"))
	must(e)
	request.Header.Set("X-Cota", "1")
	client := http.Client{Timeout: 10 * time.Second}
	if r, e := client.Do(request); e == nil {
		answer, _ := io.ReadAll(io.LimitReader(r.Body, 4096))
		r.Body.Close()
		if bytes.Contains(answer, []byte("Jobs are still running")) {
			panic(problem("Cota " + earlier + " is still working on a job. When it finishes, open Cota " + version + " again."))
		}
		for i := 0; i < 60 && r.StatusCode == http.StatusOK; i++ {
			if _, ok := running(); !ok {
				return
			}
			time.Sleep(300 * time.Millisecond)
		}
	}
	// Version 1.0.0 has no way to close itself.
	panic(problem("Cota " + version + " is installed, but Cota " + earlier + " is still open. Restart this computer, then open Cota " + version + " again."))
}
func install(root string) {
	var log *os.File
	defer func() {
		if err := recover(); err != nil {
			if log != nil {
				fmt.Fprintln(log, err)
			}
			if p, ok := err.(problem); ok {
				status("!" + string(p))
				return
			}
			status("!Check your connection and disk space, then open Cota again. Details are in " + filepath.Join(root, "setup.log") + ".")
		}
	}()
	if current, ok := running(); ok && slices.Compare(number(current), number(version)) >= 0 {
		status("ready")
		return
	}
	must(os.MkdirAll(root, 0700))
	log, e := os.OpenFile(filepath.Join(root, "setup.log"), os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0600)
	must(e)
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
		client := http.Client{Timeout: 30 * time.Minute}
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
		must(command(dir, log, uv, "venv", "--clear", "--seed", "--python", "3.12", ".venv").Run())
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
	replace()
	status("Opening your studio")
	os.Setenv("PATH", filepath.Dir(python)+string(os.PathListSeparator)+os.Getenv("PATH"))
	c := command(dir, log, python, "-m", "cota", "--port", port, "--data", filepath.Join(root, "data"))
	must(c.Start())
	ended := make(chan error, 1)
	go func() { ended <- c.Wait() }()
	for i := 0; i < 200; i++ {
		if _, ok := running(); ok {
			status("ready")
			return
		}
		select {
		case e := <-ended:
			panic(fmt.Sprint("Cota closed while starting: ", e))
		case <-time.After(300 * time.Millisecond):
		}
	}
	panic("Cota did not answer after starting.")
}

const page = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Setup · Cota</title><style>*{box-sizing:border-box}body{margin:0;min-height:100svh;display:grid;place-items:center;background:#f3f4f7;color:#101013;font:16px/1.5 system-ui,sans-serif;padding:16px}main{background:white;border:1px solid #dedee4;border-radius:16px;padding:clamp(20px,5vw,36px);width:min(100%,490px)}header{display:flex;align-items:center;gap:10px;font-weight:650;font-size:20px}svg{color:#203ce1}header span{margin-left:auto;background:#edf0ff;color:#142cbf;font-size:12px;font-weight:500;padding:4px 10px;border-radius:20px}h1{font-size:26px;font-weight:600;letter-spacing:-.02em;margin:28px 0 10px;line-height:1.2}p{font-size:14px;color:#626573;overflow-wrap:anywhere}[role=status]{color:#101013}progress{width:100%;accent-color:#203ce1}</style><main><header><svg viewBox="0 0 36 36" width="28" height="28" fill="none" stroke="currentColor" stroke-width="3.5" aria-hidden="true"><path d="M13 4H4v9m19-9h9v9M4 23v9h9m10 0h9v-9"/><path d="M23 13a7 7 0 1 0 0 10"/></svg>Cota<span>VERSION</span></header><h1>Setting up Cota</h1><progress aria-label="Setup"></progress><p role="status">Preparing Cota…</p><p id="note">Keep this tab open. Your projects stay on this computer.</p></main><script>
const show=document.querySelector('[role=status]');let missed=0;
const stop=text=>{clearInterval(timer);document.querySelector('progress').remove();document.querySelector('#note').remove();document.querySelector('h1').textContent='Setup stopped';show.textContent=text};
const timer=setInterval(async()=>{let s;try{s=await(await fetch('status')).text()}catch{if(++missed>4)stop('Open Cota again to continue.');return}
missed=0;if(s==='ready'){clearInterval(timer);location.replace('http://127.0.0.1:PORT/')}else if(s[0]==='!')stop(s.slice(1));else show.textContent=s},750)
</script></html>`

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
	html := strings.NewReplacer("VERSION", version, "PORT", port).Replace(page)
	var once sync.Once
	seen := make(chan struct{})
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
			if s == "ready" || strings.HasPrefix(s, "!") {
				once.Do(func() { close(seen) })
			}
			return
		}
		fmt.Fprint(w, html)
	})
	go func() {
		install(root)
		// Browsers wake a hidden tab once a minute. With no news after that, it was closed: open another.
		for i := 0; i < 2; i++ {
			select {
			case <-seen:
			case <-time.After(70 * time.Second):
				browse(url)
				continue
			}
			break
		}
		// Leave as soon as the result is shown. macOS ignores a second launch while the first one is open.
		time.Sleep(3 * time.Second)
		server.Close()
	}()
	browse(url)
	server.Serve(listener)
}
