# Cadastro manual de links de afiliado (Shopee / Shein)
import os, json, shutil, time, tkinter as tk
from tkinter import ttk, messagebox, filedialog

def num(t):
    t = t.strip().replace("R$", "").strip()
    if "," in t: t = t.replace(".", "").replace(",", ".")
    try: return float(t)
    except ValueError: return 0.0

def ensure(path):
    if not os.path.exists(path):
        with open(path, "w", encoding="utf-8") as f: f.write("[]")

def abrir(master, loja, bot_dir):
    path = os.path.join(bot_dir, f"links-{loja.lower()}.json"); ensure(path)
    try:
        with open(path, encoding="utf-8") as f: itens = json.load(f)
    except Exception as e:
        messagebox.showerror(loja, f"Nao consegui ler {path}:\n{e}\nO arquivo nao foi alterado."); return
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
        if not (link.startswith("http") and title and price > 0 and img):
            messagebox.showwarning(loja, "Preencha link (http...), nome, preco atual e foto.", parent=w); return
        if any(it.get("link") == link for it in itens):
            messagebox.showwarning(loja, "Este link ja esta cadastrado.", parent=w); return
        if not img.startswith("http"):
            if not (os.path.isfile(img) and img.lower().endswith((".jpg", ".jpeg", ".png"))):
                messagebox.showwarning(loja, "Foto nao encontrada (use jpg ou png).", parent=w); return
            pasta = os.path.join(bot_dir, "imagens-links"); os.makedirs(pasta, exist_ok=True)
            novo = os.path.join(pasta, f"{loja.lower()}-{int(time.time()*1000)}{os.path.splitext(img)[1].lower()}")
            shutil.copy2(img, novo); img = novo
        itens.append({"link": link, "title": title, "price": price, "old": num(v["old"].get()), "image": img})
        gravar()
        for x in v.values(): x.set("")
    def remover():
        sel = lista.curselection()
        if sel and messagebox.askyesno(loja, "Remover o link selecionado?", parent=w): del itens[sel[0]]; gravar()
    ttk.Button(w, text="Adicionar", command=adicionar).grid(row=5, column=1, sticky="w", pady=4)
    ttk.Button(w, text="Remover selecionado", command=remover).grid(row=7, column=1, sticky="w", pady=(0, 8))
    mostrar()
