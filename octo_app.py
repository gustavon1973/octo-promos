# -*- coding: utf-8 -*-
# Octo Promocoes - App Python (versao no arquivo VERSION)
# Uma janela so: instalacao guiada + perfil do Chrome + status do Gateway/Robo + logs + QR do WhatsApp.
# O Chrome so abre para o Mercado Livre. Use Firefox para o chat.
import os, sys, json, re, subprocess, threading, queue, time, shutil, webbrowser, urllib.request, tkinter as tk
from tkinter import ttk, messagebox, scrolledtext

ROOT = os.path.dirname(os.path.abspath(__file__))
def read_version():
    try:
        with open(os.path.join(ROOT, "VERSION"), encoding="utf-8") as f: return f.read().strip() or "?"
    except Exception: return "?"
APP_VERSION = read_version()
UPDATE_EVERY_MS = 12 * 60 * 60 * 1000   # verificacao automatica de atualizacao: 2x por dia
def _find_dir(candidates, filename):
    for c in candidates:
        if os.path.isfile(os.path.join(c, filename)):
            return c
    return candidates[0]
BOT_DIR = _find_dir([ROOT, os.path.join(ROOT, "bot-afiliado")], "robot-v3.js")
WAHA_DIR = _find_dir([os.path.join(ROOT, "waha"), ROOT], "gateway.js")
ROBOT_JS = os.path.join(BOT_DIR, "robot-v3.js")
GATEWAY_JS = os.path.join(WAHA_DIR, "gateway.js")
SETTINGS_FILE = os.path.join(ROOT, "octo_app_settings.json")
SHEIN_LINKS_FILE = os.path.join(ROOT, "links_shein.json")
SHEIN_HISTORY_FILE = os.path.join(BOT_DIR, "shein-sent-history.json")
API_KEY = os.environ.get("API_KEY", "octo123456")
DEFAULT_GROUP = "120363431982570926@g.us"
NO_WIN = subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0

CYCLE_SEQUENCE = ["ml", "ml", "ml", "shopee", "ml", "ml", "ml", "shopee", "shein"]

CUSTOM_SEARCH = "Busca personalizada..."
PANE_DASH, PANE_GW, PANE_BOT = "Dashboard / Avisos", "Gateway (WhatsApp)", "Robo (ML)"

# ----------------------------------------------------------------------------------------------
# Utilitarios
# ----------------------------------------------------------------------------------------------
def refresh_path():
    """Recarrega o PATH do Windows (necessario logo depois de instalar Node/Chrome com o winget)."""
    if os.name != "nt":
        return
    try:
        import winreg
        parts = []
        for hive, sub in ((winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\Session Manager\Environment"),
                          (winreg.HKEY_CURRENT_USER, "Environment")):
            try:
                with winreg.OpenKey(hive, sub) as k:
                    v, _ = winreg.QueryValueEx(k, "Path")
                    parts.append(os.path.expandvars(v))
            except OSError:
                pass
        merged = [p for p in ";".join(parts + [os.environ.get("PATH", "")]).split(";") if p]
        seen, out = set(), []
        for p in merged:
            if p.lower() not in seen:
                seen.add(p.lower()); out.append(p)
        os.environ["PATH"] = ";".join(out)
    except Exception:
        pass
    for extra in (os.path.join(os.environ.get("ProgramFiles", r"C:\Program Files"), "nodejs"),
                  os.path.join(os.environ.get("APPDATA", ""), "npm")):
        if extra and os.path.isdir(extra) and extra.lower() not in os.environ.get("PATH", "").lower():
            os.environ["PATH"] = os.environ.get("PATH", "") + ";" + extra

def find_chrome():
    cands = []
    if os.environ.get("CHROME_PATH"):
        cands.append(os.environ["CHROME_PATH"])
    cands += [r"C:\Program Files\Google\Chrome\Application\chrome.exe",
              r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
              os.path.join(os.environ.get("LOCALAPPDATA", ""), "Google", "Chrome", "Application", "chrome.exe")]
    for c in cands:
        if c and os.path.isfile(c):
            return c
    return None

def chrome_user_data():
    local = os.environ.get("LOCALAPPDATA", "")
    return os.path.join(local, "Google", "Chrome", "User Data") if local else ""

def list_profiles():
    ud = chrome_user_data()
    out = []
    if not ud or not os.path.isdir(ud):
        return out
    for name in sorted(os.listdir(ud)):
        if name == "Default" or (name.startswith("Profile ") and name[8:].isdigit()):
            label = name
            try:
                with open(os.path.join(ud, name, "Preferences"), encoding="utf-8", errors="ignore") as f:
                    pname = json.load(f).get("profile", {}).get("name", "")
                    if pname:
                        label = f"{pname} ({name})"
            except Exception:
                pass
            out.append((name, label))
    return out

def http_json(url, method="GET", payload=None, timeout=10, key=False):
    headers = {"Content-Type": "application/json"}
    if key:
        headers["X-Api-Key"] = API_KEY
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace") or "{}")

def load_shein_items(path=SHEIN_LINKS_FILE):
    """Carrega links_shein.json (aceita JSON valido ou blocos brutos de texto da SHEIN)."""
    if not os.path.isfile(path):
        return []
    try:
        raw = open(path, encoding="utf-8").read().strip()
    except Exception:
        return []
    if not raw:
        return []
    try:
        data = json.loads(raw)
        if isinstance(data, list):
            return [x for x in data if isinstance(x, dict) and (x.get("link") or x.get("url"))]
    except Exception:
        pass
    blocks = re.split(r"(?=✨\s*Oferta Relâmpago SHEIN)", raw)
    items = []
    for blk in blocks:
        blk = blk.strip()
        if not blk:
            continue
        url_m = re.search(r"https?://(?:onelink\.shein\.com|m\.shein\.com|shein\.com)/\S+", blk)
        url = url_m.group(0) if url_m else ""
        url = re.split(r"[✨💰🛒\s]", url)[0]
        if "ismg_ol" in url and not re.search(r"ismg_ol=[A-Za-z0-9_-]+$", url):
            url = ""
        price_m = re.search(r"Preço\[R\$\s*([\d.,]+)\]", blk)
        title_m = re.search(r"🛒\s*(.+?)(?=\s*https?://|$)", blk, re.S)
        title = re.sub(r"\s+", " ", title_m.group(1)).strip() if title_m else "Produto SHEIN"
        if url:
            items.append({
                "id": url,
                "title": title,
                "price": price_m.group(1) if price_m else "",
                "link": url,
            })
    return items

def shein_pending_count():
    items = load_shein_items()
    if not items:
        return 0
    sent_ids = set()
    if os.path.isfile(SHEIN_HISTORY_FILE):
        try:
            hist = json.load(open(SHEIN_HISTORY_FILE, encoding="utf-8"))
            cutoff = time.time() - 7 * 86400
            for h in hist if isinstance(hist, list) else []:
                if str(h.get("status", "")).startswith("enviado"):
                    try:
                        ts = time.mktime(time.strptime(str(h.get("at", ""))[:19], "%Y-%m-%dT%H:%M:%S"))
                    except Exception:
                        ts = time.time()
                    if ts >= cutoff:
                        sent_ids.add(str(h.get("id") or h.get("link") or ""))
        except Exception:
            pass
    return sum(1 for it in items if str(it.get("id") or it.get("link") or "") not in sent_ids)

def run_stream(cmd, cwd, log, env_extra=None):
    """Roda um comando mostrando a saida linha a linha. Retorna o codigo de saida."""
    env = dict(os.environ); env.update(env_extra or {})
    log("$ " + " ".join(cmd))
    try:
        p = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                             encoding="utf-8", errors="replace", creationflags=NO_WIN)
    except Exception as e:
        log(f"ERRO ao executar: {e}")
        return -1
    for line in p.stdout:
        line = line.rstrip()
        if line.strip():
            log(line)
    return p.wait()

# ----------------------------------------------------------------------------------------------
# Requisitos (verificacao + instalacao)
# ----------------------------------------------------------------------------------------------
def chk_node():
    refresh_path()
    node, npm = shutil.which("node"), shutil.which("npm")
    if not node: return False, "Node.js nao encontrado"
    if not npm: return False, "npm nao encontrado"
    try:
        v = subprocess.run([node, "--version"], capture_output=True, text=True, timeout=15, creationflags=NO_WIN).stdout.strip()
    except Exception as e:
        return False, f"Erro ao rodar node: {e}"
    return True, f"Node {v}"

def chk_chrome():
    c = find_chrome()
    return (True, c) if c else (False, "Google Chrome nao encontrado")

def _chk_deps(folder, pkgs):
    miss = [p for p in pkgs if not os.path.isdir(os.path.join(folder, "node_modules", p))]
    return (False, "Faltam: " + ", ".join(miss)) if miss else (True, "Todos instalados")
def chk_bot(): return _chk_deps(BOT_DIR, ["playwright", "express", "dotenv"])
def chk_gw(): return _chk_deps(WAHA_DIR, ["whatsapp-web.js", "express", "qrcode-terminal"])

def _winget_install(pkg_id, label, log):
    if not shutil.which("winget"):
        log("O 'winget' nao existe neste Windows. Vou abrir o site para voce baixar e instalar manualmente.")
        webbrowser.open("https://nodejs.org/pt/download" if "Node" in label else "https://www.google.com/chrome/")
        return False
    log(f"Instalando {label} com o winget. Se o Windows pedir permissao (UAC), clique em SIM.")
    run_stream(["winget", "install", "-e", "--id", pkg_id, "--accept-source-agreements", "--accept-package-agreements"], ROOT, log)
    refresh_path()
    return True

def inst_node(log):
    _winget_install("OpenJS.NodeJS.LTS", "Node.js LTS", log)
    ok, _ = chk_node()
    if not ok:
        log("O Node.js foi instalado mas o Windows ainda nao liberou o comando. FECHE este app e abra de novo (ABRIR-APP.bat).")
    return ok

def inst_chrome(log):
    _winget_install("Google.Chrome", "Google Chrome", log)
    return chk_chrome()[0]

def _inst_npm(folder, log, env=None):
    npm = shutil.which("npm")
    if not npm:
        log("npm nao encontrado - instale o Node.js primeiro.")
        return False
    code = run_stream([npm, "install", "--no-fund", "--no-audit"], folder, log, env)
    if code != 0:
        log(f"npm install terminou com codigo {code} (veja as linhas acima)")
    return code == 0
def inst_bot(log): return _inst_npm(BOT_DIR, log)
def inst_gw(log): return _inst_npm(WAHA_DIR, log, {"PUPPETEER_SKIP_DOWNLOAD": "1", "PUPPETEER_SKIP_CHROMIUM_DOWNLOAD": "1"})

REQS = [
    dict(key="node", name="Node.js e npm", why="Motor que roda o Gateway do WhatsApp e o Robo. Sem ele nada funciona.", check=chk_node, install=inst_node),
    dict(key="chrome", name="Google Chrome", why="O Robo abre o Chrome para o Mercado Livre e o Gateway usa o Chrome para o WhatsApp Web.", check=chk_chrome, install=inst_chrome),
    dict(key="bot", name="Pecas do Robo (Mercado Livre)", why="Bibliotecas do robo: playwright, express, dotenv.", check=chk_bot, install=inst_bot),
    dict(key="gw", name="Pecas do Gateway (WhatsApp)", why="Bibliotecas do gateway: whatsapp-web.js, express, qrcode-terminal.", check=chk_gw, install=inst_gw),
]

def quick_missing():
    out = []
    for r in REQS:
        try:
            ok, _ = r["check"]()
        except Exception:
            ok = False
        if not ok:
            out.append(r["name"])
    return out

# ----------------------------------------------------------------------------------------------
# Janela de instalacao guiada
# ----------------------------------------------------------------------------------------------
class SetupWizard(tk.Toplevel):
    def __init__(self, app, on_done=None):
        super().__init__(app)
        self.app, self.on_done = app, on_done
        self.title("Instalacao guiada - Octo Promocoes")
        self.geometry("780x660"); self.minsize(700, 560)
        self.transient(app)
        self.q = queue.Queue(); self.busy = False; self.rows = {}
        self.protocol("WM_DELETE_WINDOW", self.close)

        ttk.Label(self, text=f"Instalacao guiada  -  App v{APP_VERSION}", font=("Segoe UI", 16, "bold")).pack(anchor="w", padx=14, pady=(12, 0))
        ttk.Label(self, wraplength=730, justify="left",
                  text="Eu verifico o que o seu PC precisa e instalo o que faltar. Voce nao precisa digitar nada: "
                       "clique em \"Instalar o que falta\" e aguarde. Se o Windows pedir permissao, clique em SIM."
                  ).pack(anchor="w", padx=14, pady=(2, 8))

        box = ttk.Frame(self); box.pack(fill="x", padx=14)
        for r in REQS:
            f = ttk.Frame(box, padding=(0, 4)); f.pack(fill="x")
            icon = tk.Label(f, text="...", font=("Segoe UI", 15, "bold"), width=3, fg="#6b7280"); icon.pack(side="left")
            tf = ttk.Frame(f); tf.pack(side="left", fill="x", expand=True)
            ttk.Label(tf, text=r["name"], font=("Segoe UI", 10, "bold")).pack(anchor="w")
            ttk.Label(tf, text=r["why"], foreground="#6b7280", wraplength=640, justify="left").pack(anchor="w")
            detail = ttk.Label(tf, text="verificando...", font=("Segoe UI", 9)); detail.pack(anchor="w")
            self.rows[r["key"]] = (icon, detail)

        self.banner = tk.Label(self, text="Verificando...", font=("Segoe UI", 11, "bold"), bg="#e5e7eb", fg="#374151", pady=8)
        self.banner.pack(fill="x", padx=14, pady=8)

        bf = ttk.Frame(self); bf.pack(fill="x", padx=14)
        self.btn_install = ttk.Button(bf, text="Instalar o que falta", style="Big.TButton", command=self.install_missing)
        self.btn_install.pack(side="left")
        self.btn_verify = ttk.Button(bf, text="Verificar de novo", command=self.verify); self.btn_verify.pack(side="left", padx=8)
        self.btn_update = ttk.Button(bf, text="Verificar atualizacao do app", command=lambda: app.check_updates(manual=True)); self.btn_update.pack(side="left")
        self.btn_close = ttk.Button(bf, text="Fechar", command=self.close); self.btn_close.pack(side="right")
        self.pb = ttk.Progressbar(self, mode="indeterminate"); self.pb.pack(fill="x", padx=14, pady=(8, 0))
        self.log_box = scrolledtext.ScrolledText(self, height=12, font=("Consolas", 9)); self.log_box.pack(fill="both", expand=True, padx=14, pady=8)
        self.log_box.insert("end", "Aqui aparece, ao vivo, tudo o que o instalador estiver fazendo.\n")
        self.after(100, self.poll)
        self.verify()

    def log(self, msg): self.q.put(("log", msg))
    def set_busy(self, b):
        self.busy = b
        st = "disabled" if b else "normal"
        for w in (self.btn_install, self.btn_verify): w.config(state=st)
        if b: self.pb.start(12)
        else: self.pb.stop()

    def poll(self):
        try:
            while True:
                kind, *a = self.q.get_nowait()
                if kind == "log":
                    self.log_box.insert("end", a[0] + "\n"); self.log_box.see("end")
                elif kind == "status":
                    key, ok, detail = a
                    icon, dl = self.rows[key]
                    icon.config(text="OK" if ok else "X", fg="#16a34a" if ok else "#dc2626")
                    dl.config(text=detail, foreground="#16a34a" if ok else "#dc2626")
                elif kind == "working":
                    icon, dl = self.rows[a[0]]
                    icon.config(text="...", fg="#d97706"); dl.config(text="instalando...", foreground="#d97706")
                elif kind == "done":
                    self.set_busy(False); self.update_banner(a[0])
                    if self.on_done: self.on_done(a[0])
        except queue.Empty:
            pass
        if self.winfo_exists(): self.after(100, self.poll)

    def update_banner(self, missing):
        if not missing:
            self.banner.config(text="Tudo instalado! Feche esta janela, escolha o perfil e clique em INICIAR.", bg="#16a34a", fg="white")
            self.btn_install.config(state="disabled")
        else:
            self.banner.config(text="Falta instalar: " + ", ".join(missing) + ".  Clique em \"Instalar o que falta\".", bg="#fde68a", fg="#92400e")
            self.btn_install.config(state="normal")

    def verify(self):
        if self.busy: return
        self.set_busy(True)
        def work():
            missing = []
            for r in REQS:
                try: ok, d = r["check"]()
                except Exception as e: ok, d = False, str(e)
                self.q.put(("status", r["key"], ok, d))
                if not ok: missing.append(r["name"])
            self.q.put(("done", missing))
        threading.Thread(target=work, daemon=True).start()

    def install_missing(self):
        if self.busy: return
        self.set_busy(True)
        def work():
            for r in REQS:
                try: ok, d = r["check"]()
                except Exception as e: ok, d = False, str(e)
                self.q.put(("status", r["key"], ok, d))
                if ok: continue
                self.log(f"\n=== Instalando: {r['name']} ===")
                self.q.put(("working", r["key"]))
                try: r["install"](self.log)
                except Exception as e: self.log(f"ERRO inesperado: {e}")
                ok, d = r["check"]()
                self.q.put(("status", r["key"], ok, d))
                if not ok:
                    self.log(f"X Nao consegui instalar: {r['name']} - {d}")
                    if r["key"] == "node":
                        self.log("Sem o Node.js nao da para instalar o resto. Resolva isso e clique em 'Verificar de novo'.")
                        break
                else:
                    self.log(f"OK {r['name']} instalado")
            missing = []
            for r in REQS:
                ok, _ = r["check"]()
                if not ok: missing.append(r["name"])
            self.log("\nFIM: " + ("tudo instalado!" if not missing else "ainda falta: " + ", ".join(missing)))
            self.q.put(("done", missing))
        threading.Thread(target=work, daemon=True).start()

    def close(self):
        if self.busy:
            messagebox.showinfo("Aguarde", "A instalacao ainda esta rodando. Espere terminar para fechar.", parent=self)
            return
        self.destroy()

# ----------------------------------------------------------------------------------------------
# Janela para escolher o grupo
# ----------------------------------------------------------------------------------------------
class GroupPicker(tk.Toplevel):
    def __init__(self, app, message=""):
        super().__init__(app)
        self.app = app; self.groups = []; self.shown = []
        self.title("Escolha o grupo de destino"); self.geometry("560x520"); self.transient(app)
        ttk.Label(self, text="Escolha o grupo do WhatsApp", font=("Segoe UI", 14, "bold")).pack(anchor="w", padx=12, pady=(10, 0))
        self.msg = ttk.Label(self, text=message or "As promocoes serao enviadas para o grupo que voce escolher.", wraplength=520, justify="left")
        self.msg.pack(anchor="w", padx=12, pady=(0, 6))
        sf = ttk.Frame(self); sf.pack(fill="x", padx=12)
        ttk.Label(sf, text="Buscar:").pack(side="left")
        self.search = tk.StringVar(); self.search.trace_add("write", lambda *a: self.apply_filter())
        e = ttk.Entry(sf, textvariable=self.search); e.pack(side="left", fill="x", expand=True, padx=6); e.focus_set()
        lf = ttk.Frame(self); lf.pack(fill="both", expand=True, padx=12, pady=6)
        sb = ttk.Scrollbar(lf); sb.pack(side="right", fill="y")
        self.lb = tk.Listbox(lf, font=("Segoe UI", 10), yscrollcommand=sb.set, exportselection=False); self.lb.pack(side="left", fill="both", expand=True)
        sb.config(command=self.lb.yview)
        self.lb.bind("<<ListboxSelect>>", lambda e: self.on_select()); self.lb.bind("<Double-Button-1>", lambda e: self.choose())
        self.bind("<Return>", lambda e: self.choose())
        self.idlabel = ttk.Label(self, text="", foreground="#6b7280"); self.idlabel.pack(anchor="w", padx=12)
        self.status = ttk.Label(self, text="Carregando grupos do WhatsApp..."); self.status.pack(anchor="w", padx=12)
        bf = ttk.Frame(self); bf.pack(fill="x", padx=12, pady=10)
        self.btn_use = ttk.Button(bf, text="Usar este grupo", style="Big.TButton", command=self.choose, state="disabled"); self.btn_use.pack(side="left")
        ttk.Button(bf, text="Atualizar lista", command=self.load).pack(side="left", padx=8)
        ttk.Button(bf, text="Cancelar", command=self.destroy).pack(side="right")
        self.load()

    def load(self):
        self.status.config(text="Carregando grupos do WhatsApp...", foreground="black")
        self.btn_use.config(state="disabled")
        self.app.fetch_groups(self.loaded)

    def loaded(self, ok, result):
        if not self.winfo_exists(): return
        if not ok:
            self.status.config(text=f"Nao consegui listar os grupos: {result}", foreground="#dc2626"); return
        self.groups = result
        self.status.config(text=f"{len(result)} grupo(s) encontrado(s)." if result else
                           "Nenhum grupo encontrado. Voce precisa participar de pelo menos um grupo no WhatsApp.",
                           foreground="black" if result else "#dc2626")
        self.apply_filter()

    def apply_filter(self):
        t = self.search.get().strip().lower()
        self.shown = [g for g in self.groups if t in g["name"].lower()]
        self.lb.delete(0, "end")
        for g in self.shown:
            self.lb.insert("end", g["name"])
        cur = self.app.group_var.get().strip()
        for i, g in enumerate(self.shown):
            if g["id"] == cur:
                self.lb.selection_set(i); self.lb.see(i); self.on_select(); break

    def on_select(self):
        sel = self.lb.curselection()
        if not sel: self.btn_use.config(state="disabled"); self.idlabel.config(text=""); return
        g = self.shown[sel[0]]
        self.idlabel.config(text=g["id"]); self.btn_use.config(state="normal")

    def choose(self):
        sel = self.lb.curselection()
        if not sel: return
        g = self.shown[sel[0]]
        self.app.set_group(g["id"], g["name"])
        self.destroy()

# ----------------------------------------------------------------------------------------------
# Processos (Gateway / Robo)
# ----------------------------------------------------------------------------------------------
class ProcRunner:
    def __init__(self, name, q):
        self.name = name; self.q = q; self.proc = None; self.thread = None
    def append(self, line): self.q.put((self.name, line))
    def start(self, cmd, cwd, env_extra=None):
        if self.proc and self.proc.poll() is None:
            self.append(f"--- {self.name} ja esta rodando ---"); return
        env = dict(os.environ); env.update(env_extra or {})
        env["PYTHONUTF8"] = "1"; env["NODE_OPTIONS"] = ""
        self.append(f">>> Iniciando {self.name}: {' '.join(cmd)}  (em {cwd})")
        try:
            proc = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                                    encoding="utf-8", errors="replace", bufsize=1,
                                    creationflags=(subprocess.CREATE_NEW_PROCESS_GROUP | NO_WIN) if os.name == "nt" else 0)
        except Exception as e:
            self.append(f"ERRO ao iniciar {self.name}: {e}"); return
        self.proc = proc
        def pump():
            try:
                for line in proc.stdout: self.append(line.rstrip("\n"))
            except Exception as e:
                self.append(f"[{self.name}] fim do log: {e}")
            self.append(f"--- {self.name} terminou (codigo {proc.wait()}) ---")
        self.thread = threading.Thread(target=pump, daemon=True); self.thread.start()
    def stop(self):
        proc = self.proc; self.proc = None
        if proc and proc.poll() is None:
            self.append(f"--- Parando {self.name} ---")
            try:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/F", "/T", "/PID", str(proc.pid)], capture_output=True, creationflags=NO_WIN)
                else:
                    proc.terminate(); time.sleep(1)
                    if proc.poll() is None: proc.kill()
            except Exception as e:
                self.append(f"Erro ao parar: {e}")

# ----------------------------------------------------------------------------------------------
# App principal
# ----------------------------------------------------------------------------------------------
C_WAIT, C_PROG, C_OK, C_ERR = ("#e5e7eb", "#374151"), ("#fef3c7", "#92400e"), ("#16a34a", "#ffffff"), ("#dc2626", "#ffffff")

class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title(f"Octo Promocoes - App v{APP_VERSION}")
        self.geometry("1220x840"); self.minsize(1000, 700)
        st = ttk.Style(self)
        st.configure("Big.TButton", font=("Segoe UI", 11, "bold"), padding=8)
        self.queues = queue.Queue()
        self.runners = {}
        self.profiles = []
        self.selected_profile = tk.StringVar(value="")
        s = self.load_settings()
        self.query_var = tk.StringVar(value=s.get("query", ""))
        self.interval_var = tk.StringVar(value=str(s.get("interval", "30")))
        self.search_var = tk.StringVar(value=s.get("search_term", ""))
        self.disc_var = tk.StringVar(value=str(s.get("min_discount", "25")))
        self.rotate_var = tk.BooleanVar(value=bool(s.get("rotate", True)))
        self.light_var = tk.BooleanVar(value=bool(s.get("only_lightning", False)))
        self.tomorrow_var = tk.BooleanVar(value=bool(s.get("tomorrow", False)))
        self.full_var = tk.BooleanVar(value=bool(s.get("full_only", True)))
        self.free_var = tk.BooleanVar(value=bool(s.get("free_shipping", True)))
        self.shopee_var = tk.BooleanVar(value=bool(s.get("shopee_enabled", False)))
        self.shopee_comm_var = tk.StringVar(value=str(s.get("shopee_min_commission", "15")))
        self.shein_var = tk.BooleanVar(value=bool(s.get("shein_enabled", True)))
        self.cycle_idx = int(s.get("cycle_idx", 0)) % len(CYCLE_SEQUENCE)
        self.comm_var = tk.StringVar(value=str(s.get("min_commission", "12")))
        self.maxp_var = tk.StringVar(value=str(s.get("max_price", "500")))
        self.rating_var = tk.StringVar(value=str(s.get("min_rating", "4.7")))
        self.sales_var = tk.StringVar(value=str(s.get("min_sales", "1000")))
        self.start_var = tk.StringVar(value=str(s.get("start_hour", "6")))
        self.end_var = tk.StringVar(value=str(s.get("end_hour", "20")))
        self.group_var = tk.StringVar(value=s.get("group", DEFAULT_GROUP))
        self.group_name_var = tk.StringVar(value=s.get("group_name", ""))
        self.running = False; self.gw_ready = False; self.robot_ready = False; self.run_busy = False
        self.qr_visible = False; self.run_id = 0; self.groups_cache = []; self._picker = None
        self.setup_win = None
        self.build()
        self.protocol("WM_DELETE_WINDOW", self.on_close)
        self.after(200, self.drain)
        self.load_profiles()
        self.refresh_ui()
        if self.check_files():
            self.after(600, self.startup_check)
        self.after(300, self.check_updates)
        self.after(UPDATE_EVERY_MS, self.periodic_update_check)

    # ---------- ciclo 3x ML -> 1x Shopee -> 3x ML -> 1x Shopee -> 1x SHEIN ----------
    def resolve_next_platform(self):
        shopee_ok = bool(self.shopee_var.get())
        shein_ok = bool(self.shein_var.get()) and shein_pending_count() > 0

        for offset in range(len(CYCLE_SEQUENCE)):
            idx = (self.cycle_idx + offset) % len(CYCLE_SEQUENCE)
            slot = CYCLE_SEQUENCE[idx]
            if slot == "ml":
                return "ml", idx, False
            if slot == "shopee":
                if shopee_ok:
                    return "shopee", idx, False
                return "ml", idx, True
            if slot == "shein":
                if shein_ok:
                    return "shein", idx, False
                if shopee_ok:
                    return "shopee", idx, True
                return "ml", idx, True
        return "ml", self.cycle_idx, True

    def advance_cycle(self, used_idx):
        self.cycle_idx = (used_idx + 1) % len(CYCLE_SEQUENCE)
        self.save_settings()

    # ---------- atualizacao automatica (GitHub) ----------
    def periodic_update_check(self):
        self.check_updates()
        self.after(UPDATE_EVERY_MS, self.periodic_update_check)

    def check_updates(self, manual=False):
        if getattr(self, "_updating", False):
            return

        def work():
            try:
                import updater
                info = updater.check()
            except Exception as e:
                msg = f"Atualizacao: nao consegui verificar ({e})"
                self.ui(
                    lambda msg=msg: (
                        self.log(PANE_DASH, msg),
                        manual and messagebox.showwarning(
                            "Atualizacao",
                            msg + "\n\nConfira a internet e tente de novo.",
                        ),
                    )
                )
                return
            if isinstance(info, dict) and info.get("files"):
                self.ui(lambda info=info: self.ask_update(info, manual))
            elif manual:
                self.ui(
                    lambda: messagebox.showinfo(
                        "Atualizacao",
                        f"Voce ja esta na versao mais recente (v{APP_VERSION}).",
                    )
                )

        threading.Thread(target=work, daemon=True).start()

    def ask_update(self, info, manual=True):
        if getattr(self, "_updating", False) or getattr(self, "_asking", False): return
        if not manual and info["sha"] == getattr(self, "_declined", None): return
        nomes = "\n".join("- " + p for p, _ in info["files"][:10]) + ("\n..." if len(info["files"]) > 10 else "")
        nova = f"v{info['version']}" if info.get("version") else "nova"
        extra = "\n\nO envio automatico sera interrompido e voce precisara clicar em INICIAR de novo." if self.running else ""
        self._asking = True
        ok = messagebox.askyesno("Nova versao disponivel", f"Versao instalada: v{APP_VERSION}\nVersao disponivel: {nova}\n\n{len(info['files'])} arquivo(s) para atualizar:\n{nomes}{extra}\n\nAtualizar agora? O app fecha e abre sozinho.")
        self._asking = False
        if not ok:
            self._declined = info["sha"]
            if not getattr(self, "update_btn", None):
                self.update_btn = ttk.Button(self.top_frame, text="", command=lambda: self.ask_update(self._declined_info, True))
            self._declined_info = info
            self.update_btn.config(text=f"Atualizar para v{info.get('version') or 'nova'}")
            self.update_btn.pack(side="right", padx=(0, 8)); return
        self._updating = True
        def work():
            try:
                import updater
                updater.apply(info, log=lambda m: self.ui(lambda: self.log(PANE_DASH, m)))
                self.ui(self.restart_app)
            except Exception as e:
                self._updating = False
                self.ui(lambda: messagebox.showerror("Atualizacao falhou", f"Nao consegui concluir a atualizacao.\n{e}\n\nOs arquivos antigos estao em _backup."))
        threading.Thread(target=work, daemon=True).start()

    def restart_app(self):
        messagebox.showinfo("Atualizado", "Atualizacao concluida! O app vai fechar e abrir de novo sozinho.")
        script = os.path.abspath(__file__)
        code = "import time,subprocess,sys;time.sleep(2);subprocess.Popen([sys.executable,sys.argv[1]],cwd=sys.argv[2])"
        flags = (0x00000008 | 0x00000200) if os.name == "nt" else 0
        subprocess.Popen([sys.executable, "-c", code, script, ROOT], creationflags=flags, close_fds=True)
        self.on_close()

    # ---------- persistencia simples ----------
    def load_settings(self):
        try:
            with open(SETTINGS_FILE, encoding="utf-8") as f: return json.load(f)
        except Exception: return {}

    def save_settings(self):
        try:
            with open(SETTINGS_FILE, "w", encoding="utf-8") as f:
                json.dump({
                    "query": self.query_var.get(),
                    "interval": self.interval_var.get(),
                    "start_hour": self.start_var.get(),
                    "search_term": self.search_var.get(),
                    "min_discount": self.disc_var.get(),
                    "rotate": self.rotate_var.get(),
                    "min_rating": self.rating_var.get(),
                    "full_only": self.full_var.get(),
                    "free_shipping": self.free_var.get(),
                    "shopee_enabled": self.shopee_var.get(),
                    "shopee_min_commission": self.safe_shopee_commission(),
                    "shein_enabled": self.shein_var.get(),
                    "cycle_idx": self.cycle_idx,
                    "min_commission": self.comm_var.get(),
                    "max_price": self.maxp_var.get(),
                    "only_lightning": self.light_var.get(),
                    "tomorrow": self.tomorrow_var.get(),
                    "min_sales": self.sales_var.get(),
                    "end_hour": self.end_var.get(),
                    "group": self.group_var.get().strip(),
                    "group_name": self.group_name_var.get(),
                }, f, ensure_ascii=False, indent=1)
        except Exception as e:
            self.log(PANE_DASH, f"Aviso: nao consegui salvar as configuracoes ({e})")

    # ---------- interface ----------
    def build(self):
        top = ttk.Frame(self, padding=(10, 8)); top.pack(fill="x"); self.top_frame = top
        ttk.Label(top, text="Octo Promocoes", font=("Segoe UI", 18, "bold")).pack(side="left")
        ttk.Label(top, text=f" v{APP_VERSION}", font=("Segoe UI", 10, "bold"), foreground="#2563eb").pack(side="left", anchor="s", pady=(0, 4))
        ttk.Label(top, text="   Chrome so para o Mercado Livre - use o Firefox para o chat", font=("Segoe UI", 9)).pack(side="left")
        ttk.Button(top, text="Instalar / verificar requisitos", command=self.open_setup).pack(side="right")

        self.main = ttk.Frame(self); self.main.pack(fill="both", expand=True)
        self.left = ttk.Frame(self.main); self.left.pack(side="left", fill="both", expand=True)

        # Linha do topo: Perfil | Mercado Livre | Shopee & SHEIN
        topo = ttk.Frame(self.left); topo.pack(fill="x", padx=10, pady=4)
        topo.columnconfigure(2, weight=1)
        pf = ttk.LabelFrame(topo, text="1 - Selecione o Perfil do Chrome", padding=8); pf.grid(row=0, column=0, sticky="nsew")
        ml = ttk.LabelFrame(topo, text="Mercado Livre", padding=8); ml.grid(row=0, column=1, sticky="nsew", padx=8)
        sh = ttk.LabelFrame(topo, text="Shopee & SHEIN (Ciclo 3 ML / 1 SHP / 3 ML / 1 SHP / 1 SHEIN)", padding=8); sh.grid(row=0, column=2, sticky="nsew")

        def encaixar(ev):
            cabe = ev.width >= sum(w.winfo_reqwidth() for w in (pf, ml, sh)) + 16
            if cabe: sh.grid_configure(row=0, column=2, columnspan=1, padx=0, pady=0)
            else: sh.grid_configure(row=1, column=0, columnspan=3, padx=0, pady=(6, 0))
        topo.bind("<Configure>", encaixar)

        self.profile_box = tk.Listbox(pf, height=4, width=30, exportselection=False); self.profile_box.pack(fill="x")
        self.profile_box.bind("<<ListboxSelect>>", self.on_profile_select)
        self.profile_label = ttk.Label(pf, text="", wraplength=200, font=("Segoe UI", 9, "bold")); self.profile_label.pack(anchor="w", pady=(2, 4))
        self.btn_refresh = ttk.Button(pf, text="Atualizar perfis", command=self.load_profiles); self.btn_refresh.pack(fill="x", pady=1)
        ttk.Button(pf, text="Fechar o Chrome (liberar perfil)", command=self.kill_chrome).pack(fill="x", pady=1)
        self.btn_chrome = ttk.Button(pf, text="Testar Chrome - Abrir ML", command=self.test_chrome); self.btn_chrome.pack(fill="x", pady=1)

        ttk.Checkbutton(sh, text="Ativar Shopee no ciclo", variable=self.shopee_var, command=lambda: self.on_filters_change(force=True)).pack(anchor="w")
        sc_row = ttk.Frame(sh); sc_row.pack(anchor="w", pady=(4, 4))
        ttk.Label(sc_row, text="Comissao min. Shopee (%):").pack(side="left", padx=(0, 4))
        sp_sh = ttk.Spinbox(
            sc_row, from_=0, to=100, increment=1, width=5,
            textvariable=self.shopee_comm_var,
            command=lambda: self.on_filters_change(force=True),
        )
        sp_sh.pack(side="left")
        for ev in ("<Return>", "<FocusOut>"):
            sp_sh.bind(ev, lambda e: self.on_filters_change(force=True))

        ttk.Checkbutton(sh, text="Ativar SHEIN (links_shein.json)", variable=self.shein_var, command=lambda: self.on_filters_change(force=True)).pack(anchor="w")
        self.shein_status_lbl = ttk.Label(sh, text="", foreground="#2563eb", wraplength=240)
        self.shein_status_lbl.pack(anchor="w", pady=(4, 0))
        ttk.Button(sh, text="Recarregar links_shein.json", command=self.refresh_shein_status).pack(anchor="w", pady=(4, 0))
        ttk.Label(sh, text="Sem itens na SHEIN -> cai p/ Shopee/ML.\nSem itens na Shopee -> cai p/ ML.", foreground="#6b7280").pack(anchor="w", pady=(4, 0))
        self.refresh_shein_status()

        cf = ttk.LabelFrame(self.left, text="2 - Configuracao e acoes", padding=10); cf.pack(fill="x", padx=10, pady=4)
        gf = ttk.Frame(cf); gf.grid(row=0, column=0, sticky="w")

        def linha(pai, n):
            fr = ttk.Frame(pai); fr.grid(row=n, column=0, sticky="w", pady=2); return fr
        def marca(pai, txt, var):
            ttk.Checkbutton(pai, text=txt, variable=var, command=lambda: self.on_filters_change(force=True)).pack(side="left", padx=(0, 10))
        def rot(pai, txt): ttk.Label(pai, text=txt).pack(side="left", padx=(0, 4))
        def ao_sair(w, fn, *extra):
            for ev in ("<Return>", "<FocusOut>") + extra: w.bind(ev, fn)

        r = linha(gf, 0); rot(r, "Grupo (ID):")
        ttk.Entry(r, textvariable=self.group_var, width=30).pack(side="left")
        self.btn_groups = ttk.Button(r, text="Listar / escolher grupo", command=self.open_group_picker); self.btn_groups.pack(side="left", padx=6)
        ttk.Label(r, textvariable=self.group_name_var, font=("Segoe UI", 10, "bold"), foreground="#16a34a").pack(side="left")
        r = linha(gf, 1); rot(r, "Intervalo (min):")
        ie = ttk.Entry(r, textvariable=self.interval_var, width=6); ie.pack(side="left", padx=(0, 14)); ao_sair(ie, self.on_interval_change)
        rot(r, "Funciona das")
        for var, depois in ((self.start_var, "h  ate"), (self.end_var, "h")):
            sp = ttk.Spinbox(r, from_=0, to=23, width=3, wrap=True, format="%02.0f", textvariable=var, command=self.on_hours_change)
            sp.pack(side="left", padx=(0, 4)); ao_sair(sp, self.on_hours_change); rot(r, depois)

        r = linha(ml, 0); rot(r, "Nicho:")
        nichos = ["Todas as ofertas", CUSTOM_SEARCH] + ['Artes Marciais e Boxe', 'Basquete', 'Camping, Caça e Pesca', 'Ciclismo', 'Equitação', 'Esqui e Snowboard', 'Fitness e Musculação', 'Futebol', 'Golfe', 'Handebol', 'Jogos de Salão', 'Mergulho', 'Monitores Esportivos', 'Natação', 'Paintball', 'Patinetes e Scooters', 'Patín e Skateboard', 'Pilates e Yoga', 'Rapel, Montanhismo e Escalada', 'Rugby', 'Suplementos e Shakers', 'Tiro Esportivo', 'Tênis', 'Tênis, Paddle e Squash', 'Vôlei']
        if self.query_var.get() not in nichos: self.query_var.set(nichos[0])
        cb = ttk.Combobox(r, textvariable=self.query_var, values=nichos, state="readonly", width=26, height=15); cb.pack(side="left")
        self.search_entry = ttk.Entry(r, textvariable=self.search_var, width=20); ao_sair(self.search_entry, self.on_filters_change)
        def on_nicho(e=None):
            if self.query_var.get() == CUSTOM_SEARCH: self.search_entry.pack(side="left", padx=(6, 0)); self.search_entry.focus_set()
            else: self.search_entry.pack_forget()
            self.on_filters_change(force=True)
        cb.bind("<<ComboboxSelected>>", on_nicho)
        if self.query_var.get() == CUSTOM_SEARCH: self.search_entry.pack(side="left", padx=(6, 0))
        r = linha(ml, 1); rot(r, "Desconto min. (%)")
        sd = ttk.Combobox(r, textvariable=self.disc_var, values=["0","10","15","20","25","30","40","50","60","70"], state="readonly", width=4)
        sd.pack(side="left", padx=(0, 10)); sd.bind("<<ComboboxSelected>>", self.on_filters_change)
        rot(r, "Comissao min. (%)")
        sc = ttk.Spinbox(r, from_=0, to=50, width=4, textvariable=self.comm_var, command=self.on_filters_change); sc.pack(side="left"); ao_sair(sc, self.on_filters_change)
        r = linha(ml, 2); rot(r, "Preco max. (R$, 0 = sem limite)")
        sp = ttk.Entry(r, textvariable=self.maxp_var, width=7); sp.pack(side="left"); ao_sair(sp, self.on_filters_change)
        r = linha(ml, 3); rot(r, "Nota min.")
        sr = ttk.Spinbox(r, from_=0, to=5, increment=0.1, width=4, format="%.1f", textvariable=self.rating_var, command=self.on_filters_change); sr.pack(side="left", padx=(0, 10))
        rot(r, "Vendas min.")
        ss = ttk.Combobox(r, textvariable=self.sales_var, values=["0", "100", "500", "1000", "5000", "10000"], width=6); ss.pack(side="left")
        ao_sair(sr, self.on_filters_change); ao_sair(ss, self.on_filters_change, "<<ComboboxSelected>>")
        r = linha(ml, 4); marca(r, "FULL", self.full_var); marca(r, "Frete gratis", self.free_var); marca(r, "Chegara amanha", self.tomorrow_var)
        r = linha(ml, 5); marca(r, "So relampago", self.light_var); marca(r, "Intercalar oferta / kit / relampago", self.rotate_var)

        af = ttk.Frame(cf); af.grid(row=3, column=0, columnspan=4, sticky="w", pady=(6, 2))
        self.btn_start = ttk.Button(af, text="INICIAR", style="Big.TButton", command=self.start_all); self.btn_start.pack(side="left", padx=(0, 8))
        self.btn_stop = ttk.Button(af, text="PARAR TUDO", style="Big.TButton", command=self.stop_all)
        self.btn_run = ttk.Button(af, text="Executar Agora (1 oferta)", style="Big.TButton", command=self.run_now); self.btn_run.pack(side="left", padx=(0, 8))
        self.hint = ttk.Label(cf, text="", wraplength=700, font=("Segoe UI", 10)); self.hint.grid(row=4, column=0, columnspan=4, sticky="w", pady=(4, 0))

        self.countdown = ttk.Label(cf, text="", font=("Segoe UI", 16, "bold"), foreground="#16a34a")
        self.countdown.grid(row=5, column=0, columnspan=4, sticky="w", pady=(4, 0))

        self.cards_frame = ttk.Frame(self.left); self.cards = {}
        for i, (key, title) in enumerate((("gw", "Gateway WhatsApp"), ("bot", "Robo Mercado Livre"))):
            f = tk.Frame(self.cards_frame, bg=C_WAIT[0], padx=14, pady=8, highlightthickness=1, highlightbackground="#9ca3af")
            f.grid(row=0, column=i, sticky="nsew", padx=(0, 8) if i == 0 else (0, 0)); self.cards_frame.columnconfigure(i, weight=1)
            t = tk.Label(f, text=title, font=("Segoe UI", 11, "bold"), bg=C_WAIT[0], fg=C_WAIT[1], anchor="w")
            s = tk.Label(f, text="", font=("Segoe UI", 10), bg=C_WAIT[0], fg=C_WAIT[1], anchor="w", justify="left", wraplength=320)
            t.pack(fill="x"); s.pack(fill="x")
            self.cards[key] = (f, t, s)

        self.body = ttk.Frame(self.left); self.body.pack(fill="both", expand=True, padx=10, pady=6)
        self.notebook = ttk.Notebook(self.body); self.notebook.pack(fill="both", expand=True)
        self.texts = {}
        for name in (PANE_DASH, PANE_GW, PANE_BOT):
            f = ttk.Frame(self.notebook); self.notebook.add(f, text=name)
            txt = scrolledtext.ScrolledText(f, height=12, font=("Consolas", 9)); txt.pack(fill="both", expand=True)
            txt.insert("end", f"--- {name} - log embutido ---\n")
            self.texts[name] = txt
            if name != PANE_DASH: self.runners[name] = ProcRunner(name, self.queues)
        hf_tab = ttk.Frame(self.notebook); self.notebook.add(hf_tab, text="Enviados")
        self.hist_info = ttk.Label(hf_tab, text="", foreground="#374151"); self.hist_info.pack(anchor="w", padx=6, pady=(4, 2))
        hw = ttk.Frame(hf_tab); hw.pack(fill="both", expand=True)
        cols = ("hora", "status", "produto")
        self.hist_tree = ttk.Treeview(hw, columns=cols, show="headings", height=8)
        for c, t, w in (("hora", "Data / hora", 120), ("status", "Situacao", 150), ("produto", "Produto (duplo clique abre o link)", 560)):
            self.hist_tree.heading(c, text=t); self.hist_tree.column(c, width=w, anchor="w")
        hsb = ttk.Scrollbar(hw, orient="vertical", command=self.hist_tree.yview); self.hist_tree.configure(yscrollcommand=hsb.set)
        self.hist_tree.pack(side="left", fill="both", expand=True); hsb.pack(side="right", fill="y")
        self.hist_links = {}
        self.hist_tree.bind("<Double-1>", lambda e: self.open_history_link())
        self.hist_tree.tag_configure("ok", foreground="#15803d"); self.hist_tree.tag_configure("skip", foreground="#9ca3af"); self.hist_tree.tag_configure("warn", foreground="#c2410c")
        self.hist_sig = None
        self.after(500, self.refresh_history)
        self.qr_panel = ttk.LabelFrame(self.main, text="Conectar o WhatsApp", padding=10)
        ttk.Label(self.qr_panel, justify="left", wraplength=400, font=("Segoe UI", 10),
                  text="1. Abra o WhatsApp no celular\n2. Toque em Configuracoes > Aparelhos conectados\n3. Toque em Conectar um aparelho\n4. Aponte a camera para este QR code").pack(anchor="w", pady=(0, 8))
        self.qr_canvas = tk.Canvas(self.qr_panel, width=380, height=380, bg="white", highlightthickness=1, highlightbackground="#9ca3af"); self.qr_canvas.pack()
        ttk.Label(self.qr_panel, text="O QR se renova sozinho. Esta janela some quando conectar.", foreground="#6b7280", wraplength=400).pack(anchor="w", pady=(8, 0))

    def refresh_shein_status(self):
        items = load_shein_items()
        pend = shein_pending_count()
        plat, idx, fallback = self.resolve_next_platform()
        fb_txt = " (fallback)" if fallback else ""
        self.shein_status_lbl.config(text=f"SHEIN: {pend}/{len(items)} pendentes | Próx: {plat.upper()}{fb_txt} [{idx+1}/9]")

    # ---------- estado da interface ----------
    def set_card(self, key, state, text):
        bg, fg = {"wait": C_WAIT, "prog": C_PROG, "ok": C_OK, "err": C_ERR}[state]
        f, t, s = self.cards[key]
        f.config(bg=bg); t.config(bg=bg, fg=fg); s.config(bg=bg, fg=fg, text=text)

    def refresh_ui(self):
        has_prof = bool(self.selected_profile.get())
        self.btn_start.config(state="normal" if (has_prof and not self.running) else "disabled")
        self.btn_run.config(state="normal" if (self.running and self.gw_ready and self.robot_ready and not self.run_busy and not getattr(self, "cycle", False)) else "disabled")
        self.btn_chrome.config(state="normal" if (self.running and self.robot_ready) else "disabled")
        self.btn_groups.config(state="normal" if (self.running and self.gw_ready) else "disabled")
        self.refresh_shein_status()
        if not self.running:
            if not self.profiles: msg = "Nenhum perfil do Chrome encontrado. Abra o Chrome ao menos uma vez (ou use 'Instalar / verificar requisitos') e clique em 'Atualizar perfis'."
            elif not has_prof: msg = "Selecione um perfil na lista acima para liberar o botao INICIAR."
            else: msg = "Tudo certo. Clique em INICIAR."
        elif not self.gw_ready:
            msg = "Escaneie o QR code do WhatsApp (painel a direita)." if self.qr_visible else "Aguardando o Gateway ficar pronto..."
        elif not self.robot_ready:
            msg = "Gateway pronto. Aguardando o Robo..."
        else:
            msg = "Tudo pronto! Escolha o grupo em 'Listar / escolher grupo' (se ainda nao escolheu) e clique em Executar Agora."
        self.hint.config(text=msg)

    def show_qr_panel(self, show):
        if show and not self.qr_visible:
            self.qr_panel.pack(side="right", fill="y", padx=(0, 10), pady=4, before=self.left); self.qr_visible = True
        elif not show and self.qr_visible:
            self.qr_panel.pack_forget(); self.qr_visible = False

    def draw_qr(self, rows):
        n = len(rows); quiet = 4; cell = max(3, 380 // (n + 2 * quiet)); total = cell * (n + 2 * quiet)
        c = self.qr_canvas; c.delete("all"); c.config(width=total, height=total)
        c.create_rectangle(0, 0, total, total, fill="white", outline="white")
        for r, row in enumerate(rows):
            col = 0
            while col < n:
                if row[col] == "1":
                    end = col
                    while end + 1 < n and row[end + 1] == "1": end += 1
                    c.create_rectangle((col + quiet) * cell, (r + quiet) * cell, (end + 1 + quiet) * cell, (r + 1 + quiet) * cell, fill="black", outline="black")
                    col = end + 1
                else: col += 1

    def log(self, pane, msg): self.queues.put((pane, msg))

    def refresh_history(self):
        try:
            path = os.path.join(BOT_DIR, "sent-history.json")
            sig = (os.path.getmtime(path), os.path.getsize(path)) if os.path.isfile(path) else None
            if sig != self.hist_sig:
                self.hist_sig = sig
                data = []
                if sig:
                    with open(path, encoding="utf-8") as f: data = json.load(f)
                self.hist_tree.delete(*self.hist_tree.get_children()); self.hist_links = {}
                from datetime import datetime
                ok = 0; skip = 0
                for h in sorted(data, key=lambda x: x.get("at", ""), reverse=True)[:300]:
                    try: when = datetime.fromisoformat(h["at"].replace("Z", "+00:00")).astimezone().strftime("%d/%m %H:%M")
                    except Exception: when = "?"
                    st = h.get("status") or "registrado"
                    if st == "enviado": ok += 1
                    elif st.startswith("descartado") or st.startswith("incerto") or st.startswith("falha"): skip += 1
                    price = f"  -  R$ {h['price']:.2f}".replace(".", ",") if isinstance(h.get("price"), (int, float)) and h.get("price") else ""
                    iid = self.hist_tree.insert("", "end", values=(when, st, (h.get("title") or h.get("id") or "") + price), tags=("ok" if st == "enviado" else ("warn" if st.startswith(("incerto", "falha", "enviando")) else "skip"),))
                    self.hist_links[iid] = h.get("id", "")
                self.hist_info.config(text=f"{ok} enviado(s) e {skip} descartado(s) nos ultimos dias. Estes produtos nao sao enviados de novo (7 dias).")
        except Exception:
            pass
        self.after(5000, self.refresh_history)

    def open_history_link(self):
        sel = self.hist_tree.selection()
        if sel and self.hist_links.get(sel[0], "").startswith("http"): webbrowser.open(self.hist_links[sel[0]])
    def ui(self, fn): self.queues.put(("__ui__", fn))

    def drain(self):
        try:
            for _ in range(400):
                pane, line = self.queues.get_nowait()
                if pane == "__ui__":
                    try: line()
                    except Exception as e: self.texts[PANE_DASH].insert("end", f"[erro interno de interface: {e}]\n")
                    continue
                if pane == PANE_GW and isinstance(line, str) and line.startswith("QR_MATRIX:"):
                    self.on_qr(line[len("QR_MATRIX:"):]); continue
                txt = self.texts.get(pane)
                if txt:
                    txt.insert("end", line + "\n"); txt.see("end")
                    if int(txt.index("end-1c").split(".")[0]) > 4000: txt.delete("1.0", "1000.0")
                if pane == PANE_GW: self.on_gateway_line(line)
                elif pane == PANE_BOT: self.on_robot_line(line)
        except queue.Empty:
            pass
        self.after(150, self.drain)

    def on_qr(self, data):
        rows = data.strip().split("|")
        if not rows or any(len(r) != len(rows) or set(r) - {"0", "1"} for r in rows):
            self.log(PANE_DASH, "Recebi um QR invalido do gateway - veja a aba Gateway (WhatsApp)."); return
        if not self.running: return
        self.show_qr_panel(True); self.draw_qr(rows)
        self.set_card("gw", "prog", "Aguardando voce escanear o QR code (painel a direita)")
        self.log(PANE_GW, "[QR atualizado - painel 'Conectar o WhatsApp']")
        self.refresh_ui()

    def on_gateway_line(self, line):
        if not self.running or line.startswith("Mensagem de"): return
        low = line.lower()
        if "autenticado" in low:
            self.show_qr_panel(False); self.set_card("gw", "prog", "Autenticado - carregando o WhatsApp..."); self.refresh_ui()
        elif "gateway pronto" in low and "working" in low:
            self.set_gw_ready()
        elif "falha auth" in low:
            self.show_qr_panel(False); self.set_card("gw", "err", "Falha na autenticacao - veja a aba Gateway")
            self.alert("Gateway", "Falha na autenticacao do WhatsApp. Apague a pasta waha\\wweb-session e tente de novo.")
        elif "gateway detached" in low:
            self.gw_ready = False; self.set_card("gw", "prog", "Reiniciando o WhatsApp..."); self.refresh_ui()
        elif "cannot find module" in low:
            self.proc_failed("gw", "Faltam pecas do Gateway (Cannot find module). Abra 'Instalar / verificar requisitos'.", True)
        elif "eaddrinuse" in low:
            self.proc_failed("gw", "A porta 3000 ja esta em uso - tem outro Gateway aberto? Feche-o (ou reinicie o PC).", False)
        elif line.startswith("ERRO ao iniciar"):
            self.proc_failed("gw", line + "  (Node.js instalado? Use 'Instalar / verificar requisitos')", True)
        elif "terminou (codigo" in low:
            self.proc_died("gw", "Gateway")

    def on_robot_line(self, line):
        if not self.running: return
        low = line.lower()
        if "robo v" in low and "painel em" in low:
            self.set_robot_ready()
        elif "cannot find module" in low:
            self.proc_failed("bot", "Faltam pecas do Robo (Cannot find module). Abra 'Instalar / verificar requisitos'.", True)
        elif "eaddrinuse" in low:
            self.proc_failed("bot", "A porta 3001 ja esta em uso - tem outro Robo aberto? Feche-o (ou reinicie o PC).", False)
        elif line.startswith("ERRO ao iniciar"):
            self.proc_failed("bot", line + "  (Node.js instalado? Use 'Instalar / verificar requisitos')", True)
        elif "terminou (codigo" in low:
            self.proc_died("bot", "Robo")

    def proc_failed(self, key, msg, offer_setup):
        if key == "gw": self.gw_ready = False
        else: self.robot_ready = False
        self.set_card(key, "err", msg); self.refresh_ui()
        self.log(PANE_DASH, "ERRO: " + msg)
        self.alert("Erro ao iniciar", msg)
        if offer_setup: self.open_setup()

    def proc_died(self, key, name):
        if key == "gw": self.gw_ready = False
        else: self.robot_ready = False
        if self.cards[key][2].cget("bg") == C_ERR[0]: self.refresh_ui(); return
        self.set_card(key, "err", f"{name} parou inesperadamente - veja a aba de log")
        self.log(PANE_DASH, f"ERRO: {name} parou. Veja a aba '{PANE_GW if key == 'gw' else PANE_BOT}' para o motivo.")
        self.refresh_ui()

    def alert(self, title, msg):
        self.after(50, lambda: messagebox.showwarning(title, msg))

    def set_gw_ready(self):
        if self.gw_ready or not self.running: return
        self.gw_ready = True; self.show_qr_panel(False)
        self.set_card("gw", "ok", "OK - WhatsApp conectado (WORKING)")
        self.log(PANE_DASH, "Gateway OK: WhatsApp autenticado e pronto.")
        self.refresh_ui()
        self.fetch_groups(self.on_groups_first_load)

    def set_robot_ready(self):
        if self.robot_ready or not self.running: return
        self.robot_ready = True
        self.set_card("bot", "ok", "OK - Robo no ar (painel: http://localhost:3001/painel)")
        self.log(PANE_DASH, "Robo OK: painel em http://localhost:3001/painel")
        self.refresh_ui()
        self.push_robot_config()

    def safe_shopee_commission(self):
        try:
            v = float(str(self.shopee_comm_var.get()).replace(",", ".").strip())
            return min(100.0, max(0.0, v))
        except Exception:
            return 15.0

    def build_payload(self, override_platform=None):
        plat, idx, fallback = self.resolve_next_platform()
        if override_platform:
            plat = override_platform
        return {
            "query": self.get_query(),
            "searchTerm": self.get_search(),
            "minDiscount": self.safe_discount(),
            "rotate": self.rotate_var.get(),
            "minRating": self.safe_rating(),
            "minSales": self.safe_sales(),
            "fullOnly": self.full_var.get(),
            "freeShipping": self.free_var.get(),
            "shopeeEnabled": bool(self.shopee_var.get() or plat == "shopee"),
            "shopeeMinCommission": self.safe_shopee_commission(),
            "sheinEnabled": bool(self.shein_var.get() and plat == "shein"),
            "cycleIndex": idx,
            "cycleFallback": fallback,
            "targetPlatform": plat,
            "minCommission": self.safe_commission(),
            "maxPrice": self.safe_maxprice(),
            "onlyLightning": self.light_var.get(),
            "tomorrow": self.tomorrow_var.get(),
            "intervalMin": self.safe_interval(),
            "startHour": self.safe_hours()[0],
            "endHour": self.safe_hours()[1],
            "groupId": self.group_var.get().strip(),
        }, idx, plat

    def push_robot_config(self):
        payload, _, _ = self.build_payload()
        self.sent_filters = (
            payload["query"], payload["searchTerm"], payload["minDiscount"], payload["rotate"],
            payload["minRating"], payload["minSales"], payload["fullOnly"], payload["freeShipping"],
            payload["shopeeEnabled"], payload["shopeeMinCommission"], payload["sheinEnabled"],
            payload["minCommission"], payload["maxPrice"], payload["onlyLightning"], payload["tomorrow"]
        )
        self.sent_interval = payload["intervalMin"]
        self.sent_hours = (payload["startHour"], payload["endHour"])
        threading.Thread(target=self._push_robot_config, args=(payload,), daemon=True).start()

    def _push_robot_config(self, payload):
        try:
            http_json("http://127.0.0.1:3001/api/config", "POST", payload)
        except Exception as e:
            self.log(PANE_DASH, f"Aviso: nao consegui enviar a configuracao ao robo ({e})")

    def on_interval_change(self, ev=None):
        value = self.safe_interval()
        if value == getattr(self, "sent_interval", None) or not (self.running and self.robot_ready): return
        self.save_settings(); self.push_robot_config()

    def safe_hours(self):
        def h(v, d):
            try: return min(23, max(0, int(float(v.get()))))
            except Exception: return d
        return h(self.start_var, 6), h(self.end_var, 20)

    def on_hours_change(self, ev=None):
        hrs = self.safe_hours()
        if hrs == getattr(self, "sent_hours", None) or not (self.running and self.robot_ready):
            self.save_settings(); return
        self.save_settings(); self.push_robot_config()

    def get_query(self):
        q = self.query_var.get()
        return "" if q in ("Todas as ofertas", CUSTOM_SEARCH) else q

    def get_search(self):
        return self.search_var.get().strip() if self.query_var.get() == CUSTOM_SEARCH else ""

    def safe_discount(self):
        try: return min(95, max(0, int(float(self.disc_var.get()))))
        except Exception: return 25

    def safe_rating(self):
        try: return min(5.0, max(0.0, float(self.rating_var.get().replace(",", "."))))
        except Exception: return 4.7

    def safe_commission(self):
        try: return max(0.0, float(self.comm_var.get().replace(",", ".")))
        except Exception: return 12.0

    def safe_maxprice(self):
        try: return max(0.0, float(self.maxp_var.get().replace(",", ".")))
        except Exception: return 500.0

    def safe_sales(self):
        try: return max(0, int(float(self.sales_var.get())))
        except Exception: return 1000

    def on_filters_change(self, ev=None, force=False):
        cur = (
            self.get_query(), self.get_search(), self.safe_discount(), self.rotate_var.get(),
            self.safe_rating(), self.safe_sales(), self.full_var.get(), self.free_var.get(),
            self.shopee_var.get(), self.safe_shopee_commission(), self.shein_var.get(),
            self.safe_commission(), self.safe_maxprice(), self.light_var.get(), self.tomorrow_var.get()
        )
        changed = cur != getattr(self, "sent_filters", None)
        self.save_settings()
        self.refresh_shein_status()
        if (changed or force) and self.running and self.robot_ready: self.push_robot_config()

    def safe_interval(self):
        try: return max(1, int(self.interval_var.get() or 30))
        except ValueError: return 30

    def load_profiles(self):
        profs = list_profiles(); self.profiles = profs
        self.profile_box.config(state="normal"); self.profile_box.delete(0, "end")
        self.selected_profile.set("")
        for i, (d, label) in enumerate(profs):
            self.profile_box.insert("end", f"{i + 1} - {label}")
        if len(profs) == 1:
            self.selected_profile.set(profs[0][0]); self.profile_box.selection_set(0)
            self.profile_label.config(text=f"Perfil: {profs[0][1]} (unico - ja liberado)")
        elif not profs:
            self.profile_label.config(text="Nenhum perfil do Chrome encontrado")
        else:
            self.profile_label.config(text=f"{len(profs)} perfis - clique em um da lista")
        self.refresh_ui()

    def on_profile_select(self, ev):
        sel = self.profile_box.curselection()
        if not sel: return
        d, label = self.profiles[sel[0]]
        self.selected_profile.set(d); self.profile_label.config(text=f"Perfil selecionado: {label}")
        self.log(PANE_DASH, f"Perfil selecionado no app: {label} ({d})")
        self.refresh_ui()

    def check_files(self):
        missing = [n for n, p in (("bot-afiliado/robot-v3.js", ROBOT_JS), ("waha/gateway.js", GATEWAY_JS)) if not os.path.isfile(p)]
        if missing:
            messagebox.showwarning("Arquivos faltando", "Faltando: " + ", ".join(missing) + "\nExtraia o ZIP completo na mesma pasta deste app.")
            return False
        return True

    def kill_chrome(self):
        if messagebox.askyesno("Fechar o Chrome?", "Isso fecha TODAS as janelas do Chrome para liberar o perfil.\nUse Firefox para o chat. Continuar?"):
            try:
                subprocess.run(["taskkill", "/F", "/IM", "chrome.exe"], capture_output=True, creationflags=NO_WIN)
                self.log(PANE_DASH, "Chrome fechado (taskkill) - perfil liberado")
            except Exception as e:
                self.log(PANE_DASH, f"Erro ao fechar Chrome: {e}")

    def startup_check(self):
        miss = quick_missing()
        if miss:
            self.log(PANE_DASH, "Faltam requisitos: " + ", ".join(miss) + " - abrindo a instalacao guiada.")
            messagebox.showinfo("Bem-vindo ao Octo Promocoes", "Antes de comecar, preciso instalar algumas coisas no seu PC:\n\n- " + "\n- ".join(miss) +
                                "\n\nVou abrir a instalacao guiada. E so clicar em \"Instalar o que falta\".")
            self.open_setup()
        else:
            self.log(PANE_DASH, "Requisitos OK (Node.js, Chrome e pecas do robo/gateway).")

    def open_setup(self):
        if self.setup_win is not None and self.setup_win.winfo_exists():
            self.setup_win.lift(); return
        self.setup_win = SetupWizard(self, on_done=lambda missing: self.log(PANE_DASH, "Instalacao: " + ("tudo OK" if not missing else "falta " + ", ".join(missing))))

    def env_for_robot(self):
        env = {}
        if self.selected_profile.get(): env["CHROME_PROFILE"] = self.selected_profile.get()
        c = find_chrome()
        if c: env["CHROME_PATH"] = c
        return env

    def start_all(self):
        if self.running: return
        if not self.selected_profile.get():
            messagebox.showwarning("Selecione o perfil", "Selecione o perfil do Chrome na lista antes de iniciar."); return
        miss = quick_missing()
        if miss:
            messagebox.showwarning("Faltam requisitos", "Nao da para iniciar ainda. Falta instalar:\n\n- " + "\n- ".join(miss) + "\n\nVou abrir a instalacao guiada.")
            self.open_setup(); return
        self.save_settings()
        self.running = True; self.gw_ready = False; self.robot_ready = False; self.run_busy = False; self.cycle = False; self.run_id += 1
        self.log(PANE_DASH, f"Iniciando com o perfil: {self.selected_profile.get()} | Ciclo: 3x ML -> 1x Shopee -> 3x ML -> 1x Shopee -> 1x SHEIN")
        self.profile_box.config(state="disabled"); self.btn_refresh.config(state="disabled")
        self.btn_stop.pack(side="left", padx=(0, 8), after=self.btn_start)
        self.cards_frame.pack(fill="x", padx=10, pady=(2, 4), before=self.body)
        self.set_card("gw", "wait", "Iniciando o Gateway... (se for a 1a vez, aparece um QR code para escanear)")
        self.set_card("bot", "wait", "Iniciando o Robo...")
        self.refresh_ui()
        node = shutil.which("node") or "node"
        genv = {"OCTO_APP": "1"}; c = find_chrome()
        if c: genv["CHROME_PATH"] = c
        self.runners[PANE_GW].start([node, "gateway.js"], WAHA_DIR, genv)
        self.runners[PANE_BOT].start([node, "robot-v3.js"], BOT_DIR, self.env_for_robot())
        self.log(PANE_DASH, "Aguarde os dois cards ficarem verdes (Gateway e Robo). O Executar Agora libera sozinho. Painel: http://localhost:3001/painel")
        threading.Thread(target=self.poll_status, args=(self.run_id,), daemon=True).start()

    def poll_status(self, run_id):
        t0 = time.time(); warned = False
        while self.running and self.run_id == run_id:
            if not self.gw_ready:
                try:
                    if http_json("http://127.0.0.1:3000/api/status", timeout=3, key=True).get("status") == "WORKING":
                        self.ui(lambda: self.run_id == run_id and self.set_gw_ready())
                except Exception: pass
            if not self.robot_ready:
                try:
                    if http_json("http://127.0.0.1:3001/api/status", timeout=3).get("ok"):
                        self.ui(lambda: self.run_id == run_id and self.set_robot_ready())
                except Exception: pass
            if not warned and not self.gw_ready and time.time() - t0 > 120:
                warned = True
                self.log(PANE_DASH, "Aviso: o Gateway ainda nao ficou pronto apos 2 min - veja a aba 'Gateway (WhatsApp)' (QR pendente ou erro).")
            time.sleep(3)

    def stop_all(self):
        self.running = False; self.run_id += 1
        for r in self.runners.values(): r.stop()
        self.gw_ready = False; self.robot_ready = False; self.run_busy = False; self.cycle = False
        self.show_qr_panel(False); self.cards_frame.pack_forget(); self.btn_stop.pack_forget()
        self.profile_box.config(state="normal"); self.btn_refresh.config(state="normal")
        self.countdown.config(text="")
        self.log(PANE_DASH, "Tudo parado.")
        self.refresh_ui()

    def on_close(self):
        self.running = False
        try:
            for r in self.runners.values(): r.stop()
        finally:
            self.destroy()

    def fetch_groups(self, callback):
        def work():
            err = "sem resposta"
            for attempt in range(3):
                try:
                    data = http_json("http://127.0.0.1:3000/api/groups", timeout=40, key=True)
                    if isinstance(data, list):
                        data.sort(key=lambda g: g["name"].lower())
                        self.ui(lambda: callback(True, data)); return
                    err = str(data)
                except Exception as e:
                    err = str(e)
                time.sleep(4)
            self.ui(lambda: callback(False, err))
        threading.Thread(target=work, daemon=True).start()

    def on_groups_first_load(self, ok, result):
        if not ok:
            self.log(PANE_DASH, f"Nao consegui listar os grupos automaticamente ({result}). Clique em 'Listar / escolher grupo' para tentar de novo."); return
        self.groups_cache = result
        cur = self.group_var.get().strip()
        match = next((g for g in result if g["id"] == cur), None)
        if match:
            self.group_name_var.set(match["name"]); self.log(PANE_DASH, f"Grupo de destino: {match['name']}")
        else:
            self.log(PANE_DASH, f"{len(result)} grupo(s) no seu WhatsApp. O grupo salvo nao esta na sua conta - escolha o de destino.")
            self.open_group_picker("O grupo salvo nao existe na sua conta do WhatsApp. Escolha o grupo para onde as promocoes serao enviadas.")

    def open_group_picker(self, message=""):
        if not (self.running and self.gw_ready):
            messagebox.showinfo("Gateway ainda nao esta pronto", "A lista de grupos so fica disponivel depois que o Gateway ficar verde (WhatsApp conectado)."); return
        if self._picker is not None and self._picker.winfo_exists():
            self._picker.lift(); return
        self._picker = GroupPicker(self, message)

    def set_group(self, gid, name):
        self.group_var.set(gid); self.group_name_var.set(name); self.save_settings()
        self.log(PANE_DASH, f"Grupo escolhido: {name}  ->  {gid}")
        if self.robot_ready: self.push_robot_config()

    def run_now(self):
        if not (self.running and self.gw_ready and self.robot_ready) or self.run_busy or getattr(self, "cycle", False): return
        if self.query_var.get() == CUSTOM_SEARCH and not self.search_var.get().strip():
            messagebox.showwarning("Busca personalizada", "Digite o que voce quer buscar (ao lado do Nicho) ou escolha outro nicho."); return
        payload, idx, plat = self.build_payload()
        self.save_settings(); self.sent_interval = payload["intervalMin"]
        self.run_busy = True; self.refresh_ui()
        self.log(PANE_DASH, f"Executar Agora: [{plat.upper()}] passo {idx+1}/9 (pode levar 1-2 min)...")
        threading.Thread(target=self._run_now_thread, args=(payload, idx, plat), daemon=True).start()
        self.run_t0 = time.time(); self.tick_countdown(self.run_id)

    def tick_countdown(self, run_id):
        if not (self.run_busy and self.running and self.run_id == run_id): return
        left = int(getattr(self, "run_estimate", 90) - (time.time() - self.run_t0))
        self.countdown.config(text=f"Enviando em ~{left // 60:02d}:{left % 60:02d}" if left > 0 else "Finalizando o envio...")
        self.after(1000, lambda: self.tick_countdown(run_id))

    def _run_now_thread(self, payload, idx, plat):
        try:
            res = http_json("http://127.0.0.1:3001/api/run-n8n", "POST", payload, timeout=300)
            if res.get("ok"):
                self.ui(lambda r=self.run_id, i=idx: (self.advance_cycle(i), self.start_cycle(r)))
                self.run_estimate = time.time() - self.run_t0
                self.log(PANE_DASH, f"Executar Agora: OK - {res.get('msg', '')} {res.get('title', '')}")
            else:
                if plat == "shein" and self.shopee_var.get():
                    fb_payload, _, _ = self.build_payload(override_platform="shopee")
                    res = http_json("http://127.0.0.1:3001/api/run-n8n", "POST", fb_payload, timeout=300)
                if not res.get("ok") and plat in ("shein", "shopee"):
                    fb_payload, _, _ = self.build_payload(override_platform="ml")
                    res = http_json("http://127.0.0.1:3001/api/run-n8n", "POST", fb_payload, timeout=300)
                if res.get("ok"):
                    self.ui(lambda r=self.run_id, i=idx: (self.advance_cycle(i), self.start_cycle(r)))
                    self.run_estimate = time.time() - self.run_t0
                    self.log(PANE_DASH, f"Executar Agora (fallback): OK - {res.get('msg', '')} {res.get('title', '')}")
                else:
                    msg = res.get("msg", str(res)); self.log(PANE_DASH, f"Executar Agora FALHOU: {msg}")
                    self.alert("Executar Agora falhou", msg)
        except Exception as e:
            self.log(PANE_DASH, f"Executar Agora FALHOU: {e}"); self.alert("Executar Agora falhou", f"{e}\n\nO robo esta rodando?")
        def done():
            self.run_busy = False
            if not self.cycle: self.countdown.config(text="")
            self.refresh_ui()
        self.ui(done)

    def start_cycle(self, run_id):
        if not (self.running and self.run_id == run_id): return
        self.cycle = True; self.refresh_ui()
        threading.Thread(target=self.watch_cycle, args=(run_id,), daemon=True).start()

    def watch_cycle(self, run_id):
        while self.running and self.run_id == run_id and self.cycle:
            try:
                s = http_json("http://127.0.0.1:3001/api/status", timeout=3)
                m, sec = int(s["remainMin"]), int(s["remainSec"])
                self.ui(lambda a=s, m=m, sec=sec: self.show_cycle(run_id, a, m, sec))
            except Exception:
                pass
            time.sleep(1)

    def show_cycle(self, run_id, status, m, sec):
        if not (self.running and self.run_id == run_id): return
        waiting = m > 0 or sec > 0
        tot = m * 60 + sec
        clock = f"{tot // 3600}:{tot % 3600 // 60:02d}:{tot % 60:02d}" if tot >= 3600 else f"{m:02d}:{sec:02d}"
        if status.get("running") or (status.get("auto") and not waiting):
            self.countdown.config(text="Enviando promocao...")
        elif waiting and status.get("outside"):
            self.countdown.config(text=f"Fora do horario - retoma as {int(status.get('startHour', 6)):02d}h (em {clock})")
        elif waiting:
            self.countdown.config(text=f"Proximo envio em {clock}")
        else:
            self.cycle = False; self.countdown.config(text=""); self.refresh_ui()

    def test_chrome(self):
        self.log(PANE_DASH, "Testar Chrome: pedindo para o robo abrir o ML...")
        threading.Thread(target=self._test_chrome_thread, daemon=True).start()
    def _test_chrome_thread(self):
        try:
            res = http_json("http://127.0.0.1:3001/api/test-chrome", timeout=90)
            self.log(PANE_DASH, f"Testar Chrome resultado: {json.dumps(res, ensure_ascii=False)[:500]}")
            if not res.get("ok"): self.alert("Testar Chrome falhou", res.get("msg", str(res)))
        except Exception as e:
            self.log(PANE_DASH, f"Testar Chrome FALHOU: {e}"); self.alert("Testar Chrome falhou", str(e))

if __name__ == "__main__":
    refresh_path()
    app = App(); app.mainloop()