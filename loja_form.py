# Configuracao da loja (grava bot-afiliado/site-config.json, que fica so neste PC)
import os, json, re, threading, urllib.request, urllib.error, tkinter as tk
from tkinter import ttk, messagebox

DOMINIO = ".octomasterclass.com.br"

def abrir(master, bot_dir):
    path = os.path.join(bot_dir, "site-config.json")
    try:
        with open(path, encoding="utf-8-sig") as f: c = json.load(f)
    except Exception: c = {}
    m = re.match(r"https://([a-z0-9-]+)" + re.escape(DOMINIO), c.get("url", ""))
    w = tk.Toplevel(master); w.title("Configurar loja")
    ativo = tk.BooleanVar(value=c.get("ativo", True))
    sub = tk.StringVar(value=m.group(1) if m else "")
    token = tk.StringVar(value=c.get("chave", ""))
    dias = tk.StringVar(value=str(c.get("dias", 7)))
    ttk.Checkbutton(w, text="Publicar os envios na minha loja", variable=ativo).grid(row=0, column=0, columnspan=3, sticky="w", padx=8, pady=6)
    ttk.Label(w, text="Subdominio").grid(row=1, column=0, sticky="w", padx=8)
    ttk.Entry(w, textvariable=sub, width=20).grid(row=1, column=1, sticky="w")
    ttk.Label(w, text=DOMINIO).grid(row=1, column=2, sticky="w", padx=(0, 8))
    ttk.Label(w, text="Token da loja").grid(row=2, column=0, sticky="w", padx=8)
    ttk.Entry(w, textvariable=token, show="*", width=44).grid(row=2, column=1, columnspan=2, sticky="w", pady=4)
    ttk.Label(w, text="Apagar apos (dias, 0 = nunca)").grid(row=3, column=0, sticky="w", padx=8)
    ttk.Spinbox(w, from_=0, to=365, textvariable=dias, width=6).grid(row=3, column=1, sticky="w")

    def salvar():
        s, t = sub.get().strip().lower(), token.get().strip()
        if ativo.get() and (not re.fullmatch(r"[a-z0-9-]+", s) or len(t) < 32):
            messagebox.showwarning("Loja", "Informe o subdominio (so o nome) e o token (32+ caracteres).", parent=w); return None
        try: d = max(0, int(dias.get()))
        except ValueError: d = 7
        novo = {"ativo": ativo.get(), "url": f"https://{s}{DOMINIO}/ingest.php" if s else "", "chave": t, "dias": d}
        with open(path, "w", encoding="utf-8") as f: json.dump(novo, f, indent=2)
        return novo

    def testar():
        n = salvar()
        if not n or not n["url"]: return
        def work():
            try:
                req = urllib.request.Request(n["url"].replace("ingest.php", "limpar.php"), data=b'{"dias":0}',
                                             headers={"Content-Type": "application/json", "X-Octo-Token": n["chave"]})
                urllib.request.urlopen(req, timeout=15).read(); msg = "Conexao com a loja OK."
            except urllib.error.HTTPError as e: msg = f"A loja recusou (erro {e.code}). 401 = token diferente; 404 = falta o limpar.php."
            except Exception as e: msg = f"Nao consegui conectar: {e}"
            master.after(0, lambda: messagebox.showinfo("Loja", msg, parent=w if w.winfo_exists() else master))
        threading.Thread(target=work, daemon=True).start()

    ttk.Button(w, text="Testar conexao", command=testar).grid(row=4, column=0, padx=8, pady=10, sticky="w")
    ttk.Button(w, text="Salvar", command=lambda: salvar() and w.destroy()).grid(row=4, column=1, sticky="w")
