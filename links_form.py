# Cadastro manual de links de afiliado (Shopee / Shein)
import os, io, re, csv, json, shutil, time, tkinter as tk
from tkinter import ttk, messagebox, filedialog

def num(t):
    t = t.strip().replace("R$", "").strip()
    if "," in t: t = t.replace(".", "").replace(",", ".")
    try: return float(t)
    except ValueError: return 0.0

def ensure(path):
    if not os.path.exists(path):
        with open(path, "w", encoding="utf-8") as f: f.write("[]")

def ler_texto(texto):
    """Lista copiada da Shein: 'Preco[R$x] ... (sacola) Nome' e o link na linha seguinte."""
    for m in re.finditer(r"Pre[cç]o\s*\[R\$\s*([\d.,]+)\][^\n]*?\U0001F6D2\s*([^\n]+?)\s*\n\s*(https?://\S+)", texto.replace("\r", "")):
        nome = re.sub(r"\s*\d+\+?\s*vendidos?$", "", m.group(2).strip())[:150]
        yield {"link": m.group(3), "title": nome, "price": num(m.group(1)), "old": 0.0, "image": ""}

def ler_arquivo(arq):
    try:
        with open(arq, encoding="utf-8-sig") as f: texto = f.read()
    except UnicodeDecodeError: texto = ""
    itens = list(ler_texto(texto))
    return itens if itens else list(ler_csv(arq))

def ler_csv(arq):
    for enc in ("utf-8-sig", "latin-1"):
        try:
            with open(arq, encoding=enc, newline="") as f: texto = f.read()
            break
        except UnicodeDecodeError: continue
    try: dialeto = csv.Sniffer().sniff(texto[:5000], delimiters=",;\t")
    except csv.Error: dialeto = csv.excel
    linhas = list(csv.DictReader(io.StringIO(texto), dialect=dialeto))
    if not linhas: raise ValueError("arquivo sem linhas")
    cols = [c for c in linhas[0] if c]
    def achar(*nomes):
        for n in nomes:
            for c in cols:
                if n in c.lower(): return c
    m = {"link": achar("offer link", "link de oferta", "link da oferta", "link de afiliado", "short link", "offer_link"),
         "title": achar("item name", "nome do item", "nome do produto", "product name", "title", "nome"),
         "price": achar("sale_price", "preço atual", "price", "preço", "preco"),
         "image": achar("image", "imagem", "foto"),
         "comm": achar("taxa de comiss", "commission rate"), "produto": achar("link do produto", "product link")}
    falta = [k for k in ("link", "title", "price") if not m[k]]
    if falta: raise ValueError(f"nao achei as colunas {falta}. Colunas do arquivo: {cols}")
    for ln in linhas:
        g = lambda k: (ln.get(m[k]) or "").strip() if m[k] else ""
        it = {"link": g("link"), "title": g("title"), "price": num(g("price").split(" - ")[0]), "old": 0.0, "image": g("image").split(",")[0].strip(),
              "commission": num(g("comm").replace("%", "")), "produto": g("produto")}
        if it["link"].startswith("http") and it["title"] and it["price"] > 0: yield it

def abrir(master, loja, bot_dir):
    path = os.path.join(bot_dir, f"links-{loja.lower()}.json"); ensure(path)
    try:
        with open(path, encoding="utf-8") as f: itens = json.load(f)
    except Exception as e:
        try:
            with open(path, encoding="utf-8-sig") as f: itens = list(ler_texto(f.read()))
        except Exception: itens = []
        if itens: shutil.copy2(path, path + ".original")
    if not isinstance(locals().get("itens"), list) or (not itens and os.path.getsize(path) > 2):
        messagebox.showerror(loja, f"Nao consegui ler {path}.\nO arquivo nao foi alterado."); return
    w = tk.Toplevel(master); w.title(f"Links de afiliado - {loja}")
    campos = [("link", "Link de afiliado *"), ("title", "Nome do produto *"), ("price", "Preco atual (R$) *"),
              ("old", "Preco antigo (R$)"), ("image", "Foto: arquivo ou URL (jpg/png) *")]
    v = {}
    for i, (k, t) in enumerate(campos):
        ttk.Label(w, text=t).grid(row=i, column=0, sticky="w", padx=8, pady=3)
        v[k] = tk.StringVar(); ttk.Entry(w, textvariable=v[k], width=60).grid(row=i, column=1, sticky="we", pady=3)
    def escolher():
        p = filedialog.askopenfilename(parent=w, filetypes=[("Imagens", "*.jpg *.jpeg *.png")])
        if p: v["image"].set(p)
    ttk.Button(w, text="Escolher foto...", command=escolher).grid(row=4, column=2, padx=8)
    lista = tk.Listbox(w, width=90, height=9); lista.grid(row=6, column=0, columnspan=3, padx=8, pady=6)
    def mostrar():
        lista.delete(0, "end")
        for it in itens: lista.insert("end", f"{it.get('title','')[:60]}  -  R$ {it.get('price',0):.2f}  -  {it.get('link','')}")
    def gravar():
        with open(path + ".tmp", "w", encoding="utf-8") as f: json.dump(itens, f, ensure_ascii=False, indent=2)
        os.replace(path + ".tmp", path); mostrar()
    def adicionar():
        link, title, img = v["link"].get().strip(), v["title"].get().strip(), v["image"].get().strip().strip('"')
        price = num(v["price"].get())
        if not (link.startswith("http") and title and price > 0 and (img or loja == "Shopee")):
            messagebox.showwarning(loja, "Preencha link (http...), nome, preco atual e foto.", parent=w); return
        if img and not img.startswith("http"):
            if not (os.path.isfile(img) and img.lower().endswith((".jpg", ".jpeg", ".png"))):
                messagebox.showwarning(loja, "Foto nao encontrada (use jpg ou png).", parent=w); return
            pasta = os.path.join(bot_dir, "imagens-links"); os.makedirs(pasta, exist_ok=True)
            novo = os.path.join(pasta, f"{loja.lower()}-{int(time.time()*1000)}{os.path.splitext(img)[1].lower()}")
            shutil.copy2(img, novo); img = novo
        ant = next((it for it in itens if it.get("link") == link), {})
        itens[:] = [it for it in itens if it.get("link") != link]   # mesmo link = atualiza
        itens.append({**ant, "link": link, "title": title, "price": price, "old": num(v["old"].get()), "image": img})
        gravar()
        for x in v.values(): x.set("")
    def remover():
        sel = lista.curselection()
        if sel and messagebox.askyesno(loja, "Remover o link selecionado?", parent=w): del itens[sel[0]]; gravar()
    ttk.Button(w, text="Adicionar", command=adicionar).grid(row=5, column=1, sticky="w", pady=4)
    ttk.Button(w, text="Remover selecionado", command=remover).grid(row=7, column=1, sticky="w", pady=(0, 8))
    def importar():
        arqs = filedialog.askopenfilenames(parent=w, filetypes=[("Listas", "*.csv *.txt *.json"), ("Todos", "*.*")])
        if not arqs: return
        try: novos = list({n["link"]: n for a in arqs for n in ler_arquivo(a)}.values())
        except Exception as e: messagebox.showerror(loja, f"Nao consegui importar:\n{e}", parent=w); return
        tem = {i.get("link") for i in itens}; novos = [n for n in novos if n["link"] not in tem]
        itens.extend(novos); gravar()
        sem = sum(1 for n in novos if not n["image"])
        messagebox.showinfo(loja, f"{len(novos)} produto(s) importado(s). " + ("O robo busca a foto na hora de enviar." if loja == "Shopee" else f"{sem} sem foto: escolha a foto de cada um."), parent=w)
    def colar():
        try: texto = w.clipboard_get()
        except tk.TclError: texto = ""
        tem = {i.get("link") for i in itens}; novos = list({n["link"]: n for n in ler_texto(texto) if n["link"] not in tem}.values())
        itens.extend(novos); gravar()
        messagebox.showinfo(loja, f"{len(novos)} produto(s) novo(s) colado(s)." if novos else "Nao achei produtos novos no texto copiado.", parent=w)
    ttk.Button(w, text="Colar lista copiada", command=colar).grid(row=7, column=0, padx=8, sticky="w", pady=(0, 8))
    def editar(e=None):
        sel = lista.curselection()
        if sel:
            for k, x in v.items(): x.set(str(itens[sel[0]].get(k) or ""))
    lista.bind("<<ListboxSelect>>", editar)
    ttk.Button(w, text="Importar arquivo...", command=importar).grid(row=5, column=1, sticky="e", pady=4)
    mostrar()


def token_lomadee(master, bot_dir):
    """Token da Lomadee: fica so neste PC (bot-afiliado/lomadee-config.json)."""
    import threading, urllib.request, urllib.error
    path = os.path.join(bot_dir, "lomadee-config.json")
    try:
        with open(path, encoding="utf-8-sig") as f: atual = json.load(f).get("token", "")
    except Exception: atual = ""
    w = tk.Toplevel(master); w.title("Token da Lomadee")
    token = tk.StringVar(value=atual)
    ttk.Label(w, text="Token (x-api-key)").grid(row=0, column=0, padx=8, pady=8)
    ttk.Entry(w, textvariable=token, show="*", width=54).grid(row=0, column=1, columnspan=2, padx=(0, 8))
    def salvar():
        with open(path, "w", encoding="utf-8") as f: json.dump({"token": token.get().strip()}, f)
    def testar():
        salvar()
        def work():
            try:
                req = urllib.request.Request("https://api.lomadee.com.br/affiliate/channels", headers={"x-api-key": token.get().strip(), "User-Agent": "OctoPromocoes"})
                r = json.load(urllib.request.urlopen(req, timeout=20)); n = len(r.get("data", []))
                msg = f"Token OK. {n} canal(is)." if n else "Token OK, mas sem canal: crie um canal no painel da Lomadee."
            except urllib.error.HTTPError as e: msg = f"A Lomadee recusou (erro {e.code}). 401 = token errado; 403 = falta permissao (scope)."
            except Exception as e: msg = f"Nao consegui conectar: {e}"
            master.after(0, lambda: messagebox.showinfo("Lomadee", msg, parent=w if w.winfo_exists() else master))
        threading.Thread(target=work, daemon=True).start()
    ttk.Button(w, text="Testar", command=testar).grid(row=1, column=1, sticky="w", pady=(0, 8))
    ttk.Button(w, text="Salvar", command=lambda: (salvar(), w.destroy())).grid(row=1, column=2, sticky="w", pady=(0, 8))
