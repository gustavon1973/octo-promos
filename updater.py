"""Atualizador do Octo Promocoes via GitHub (repositorio privado, token somente leitura).
Compara o commit mais recente com o instalado e baixa so os arquivos que mudaram."""
import os, json, time, hashlib, shutil, subprocess, urllib.request, urllib.error

ROOT = os.path.dirname(os.path.abspath(__file__))
CFG_FILE = os.path.join(ROOT, "update-config.json")   # {"repo": "dono/repositorio", "branch": "main", "token": "github_pat_..."}
VER_FILE = os.path.join(ROOT, ".octo-version")
# nunca sobrescreve dados do usuario
SKIP_FILES = {"update-config.json", ".octo-version", "octo_app_settings.json", "bot-afiliado/sent-history.json", "bot-afiliado/links-shopee.json", "bot-afiliado/links-shein.json", "bot-afiliado/links-lomadee.json", "bot-afiliado/lomadee-config.json", "bot-afiliado/site-config.json", ".gitignore", "README.md"}
SKIP_PARTS = ("node_modules/", ".git/", "_backup/", ".wwebjs_auth/", "session")


DEFAULT_REPO = "gustavon1973/octo-promos"   # repositorio publico: nao precisa de token nem de configuracao
DEFAULT_BRANCH = "main"


def load_config():
    """Sem update-config.json usa o repositorio padrao, sem token (repositorio publico).
    Para repositorio privado, crie o update-config.json com o token."""
    cfg = {"repo": DEFAULT_REPO, "branch": DEFAULT_BRANCH, "token": ""}
    try:
        with open(CFG_FILE, encoding="utf-8") as f: cfg.update({k: v for k, v in json.load(f).items() if v})
    except Exception: pass
    return cfg


def installed_version():
    try:
        with open(VER_FILE, encoding="utf-8") as f: return f.read().strip()
    except Exception: return ""


def _get(cfg, url, raw=False, timeout=20):
    req = urllib.request.Request(url, headers={
        **({"Authorization": "Bearer " + cfg["token"]} if cfg.get("token") else {}),
        "Accept": "application/vnd.github.raw+json" if raw else "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "octo-promocoes-updater"})
    with urllib.request.urlopen(req, timeout=timeout) as r: data = r.read()
    return data if raw else json.loads(data.decode("utf-8"))


def _git_sha(path):
    with open(path, "rb") as f: data = f.read()
    return hashlib.sha1(b"blob %d\0" % len(data) + data).hexdigest()


def _skip(p):
    return p in SKIP_FILES or any(part in p for part in SKIP_PARTS)


def check():
    """Devolve {'sha','files':[(path, blob_sha)],'version'}; files vazio = atualizado. Levanta excecao se falhar a rede."""
    cfg = load_config()
    base = f"https://api.github.com/repos/{cfg['repo']}"
    head = _get(cfg, f"{base}/commits/{cfg['branch']}")["sha"]
    if head == installed_version(): return {"sha": head, "files": [], "version": ""}
    tree = _get(cfg, f"{base}/git/trees/{head}?recursive=1", timeout=30)["tree"]
    files = []; vsha = ""
    for t in tree:
        if t["type"] == "blob" and t["path"] == "VERSION": vsha = t["sha"]
        if t["type"] != "blob" or _skip(t["path"]): continue
        local = os.path.join(ROOT, *t["path"].split("/"))
        if not os.path.exists(local) or _git_sha(local) != t["sha"]:
            files.append((t["path"], t["sha"]))
    if not files:  # so o commit mudou (ex.: arquivos ignorados)
        with open(VER_FILE, "w", encoding="utf-8") as f: f.write(head)
        return {"sha": head, "files": [], "version": ""}
    ver = ""
    if vsha:
        try: ver = _get(cfg, f"{base}/git/blobs/{vsha}", raw=True).decode("utf-8", "ignore").strip()
        except Exception: pass
    # VERSION por ultimo: so muda depois que todo o resto foi gravado
    files.sort(key=lambda f: f[0] == "VERSION")
    return {"sha": head, "files": files, "version": ver}


def apply(info, log=print):
    cfg = load_config(); base = f"https://api.github.com/repos/{cfg['repo']}"
    backup = os.path.join(ROOT, "_backup", time.strftime("%Y%m%d-%H%M%S"))
    novos = []
    for path, sha in info["files"]:           # baixa tudo primeiro; so grava se todos chegarem
        novos.append((path, _get(cfg, f"{base}/git/blobs/{sha}", raw=True, timeout=60)))
    for path, data in novos:
        dest = os.path.join(ROOT, *path.split("/"))
        if os.path.exists(dest):
            b = os.path.join(backup, *path.split("/")); os.makedirs(os.path.dirname(b), exist_ok=True); shutil.copy2(dest, b)
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        tmp = dest + ".octo-tmp"
        with open(tmp, "wb") as f: f.write(data)
        os.replace(tmp, dest); log("Atualizado: " + path)
    for path, _ in info["files"]:             # dependencias novas
        if path.endswith("package.json"):
            d = os.path.dirname(os.path.join(ROOT, *path.split("/")))
            log("npm install em " + d)
            subprocess.run("npm install", cwd=d, shell=True, timeout=900)
    with open(VER_FILE, "w", encoding="utf-8") as f: f.write(info["sha"])
