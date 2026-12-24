# -*- coding: utf-8 -*-
import csv
import json
import os
import random
import re
import urllib.parse
import urllib.request
from datetime import datetime, timezone

DAY_SEC = 86400


def parse_preco_br(val):
    s = re.sub(r"[^\d,.-]", "", str(val or "").strip())
    if not s:
        return 0.0
    if "," in s and "." in s:
        s = s.replace(".", "").replace(",", ".")
    elif "," in s:
        s = s.replace(",", ".")
    try:
        return float(s)
    except ValueError:
        return 0.0


def normalize_shein_image(url):
    u = str(url or "").strip()
    if not u:
        return ""
    if u.startswith("//"):
        u = "https:" + u
    parsed = urllib.parse.urlsplit(u)
    if parsed.scheme not in ("https", "http"):
        return ""
    host = parsed.hostname.lower() if parsed.hostname else ""
    if not (host == "img.ltwebstatic.com" or host.endswith(".ltwebstatic.com")):
        return ""
    path = re.sub(r"_thumbnail_\d+x(?=\.)", "", parsed.path, flags=re.I)
    return urllib.parse.urlunsplit(("https", host, path, "", ""))


def load_json_list(path):
    if not os.path.isfile(path):
        return []
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except Exception:
        return []


def load_json_dict(path):
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def save_json_atomic(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    os.replace(tmp, path)


def load_shein_csv(csv_path):
    if not os.path.isfile(csv_path):
        return []
    items = []
    with open(csv_path, encoding="utf-8-sig", newline="") as f:
        for row in csv.DictReader(f):
            pid = (row.get("id") or row.get("ID") or "").strip()
            titulo = (row.get("titulo") or row.get("Nome") or "").strip()
            link = (row.get("link_afiliado") or row.get("Link") or "").strip()
            preco = parse_preco_br(row.get("preco") or row.get("Preco"))
            if not (pid and titulo and link and preco > 0):
                continue
            items.append({
                "id": pid,
                "title": titulo,
                "price": preco,
                "price_old": parse_preco_br(row.get("preco_antigo")),
                "commission": parse_preco_br(row.get("comissao")),
                "affiliate_link": link,
                "image": normalize_shein_image(row.get("imagem")),
            })
    return items


def is_blocked(history, pid, now_ts):
    for h in history:
        if str(h.get("id")) != str(pid):
            continue
        st = str(h.get("status") or "").lower()
        if st.startswith("descartado"):
            continue
        try:
            at = datetime.fromisoformat(str(h.get("at")).replace("Z", "+00:00")).timestamp()
        except Exception:
            continue
        age = now_ts - at
        if st in ("enviado", "enviando") and age < 7 * DAY_SEC:
            return True
        if st.startswith("incerto") and age < DAY_SEC:
            return True
    return False


def pick_shein_product(root_dir, min_commission=0.0):
    csv_path = os.path.join(root_dir, "shein-products.csv")
    hist_path = os.path.join(root_dir, "shein-sent-history.json")
    cache_path = os.path.join(root_dir, "shein-image-cache.json")

    products = load_shein_csv(csv_path)
    if not products:
        return None, "CSV SHEIN vazio ou ausente (shein-products.csv)"

    history = load_json_list(hist_path)
    cache = load_json_dict(cache_path)
    now_ts = datetime.now(timezone.utc).timestamp()

    pool = []
    for p in products:
        if min_commission > 0 and p["commission"] < min_commission:
            continue
        if is_blocked(history, p["id"], now_ts):
            continue
        imgs = []
        if p["image"]:
            imgs.append(p["image"])
        for u in cache.get(p["id"], []):
            nu = normalize_shein_image(u)
            if nu and nu not in imgs:
                imgs.append(nu)
        if imgs:
            p["images"] = imgs
            pool.append(p)

    if not pool:
        return None, "Sem produtos SHEIN elegíveis com imagem em cache/CSV"
    return random.choice(pool), ""


def build_shein_copy(product):
    preco = f"{product['price']:.2f}".replace(".", ",")
    bloco_preco = f"💰 *Preço: R$ {preco}*"
    if product["price_old"] > product["price"]:
        antigo = f"{product['price_old']:.2f}".replace(".", ",")
        bloco_preco = f"❌ De: ~R$ {antigo}~\n💰 *Por apenas: R$ {preco}*"
    return (
        f"✨ *Achadinho SHEIN* ✨\n\n"
        f"👗 *{product['title']}*\n\n"
        f"{bloco_preco}\n\n"
        f"🛒 *Compre aqui:*\n{product['affiliate_link']}"
    )


def send_shein_via_gateway(gateway_url, api_key, group_id, product):
    hist_path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "shein-sent-history.json")
    history = load_json_list(hist_path)
    now_iso = datetime.now(timezone.utc).isoformat()

    text = build_shein_copy(product)
    payload = {"chatId": group_id, "text": text}

    # Tenta baixar a imagem no Python (ou deixe o gateway/robô validar)
    for img_url in product.get("images", [])[:2]:
        try:
            req = urllib.request.Request(
                img_url,
                headers={
                    "User-Agent": "Mozilla/5.0",
                    "Referer": "https://m.shein.com/",
                },
            )
            with urllib.request.urlopen(req, timeout=20) as resp:
                ctype = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
                raw = resp.read()
                if ctype in ("image/jpeg", "image/jpg", "image/png", "image/webp") and 4000 <= len(raw) <= 8 * 1024 * 1024:
                    import base64
                    payload["imageBase64"] = base64.b64encode(raw).decode("ascii")
                    payload["imageMime"] = "image/jpeg" if ctype == "image/jpg" else ctype
                    break
        except Exception:
            continue

    history.append({"id": product["id"], "title": product["title"], "at": now_iso, "status": "enviando"})
    save_json_atomic(hist_path, history)

    req = urllib.request.Request(
        gateway_url.rstrip("/") + "/api/sendText",
        data=json.dumps(payload).encode("utf-8"),
        headers={"Content-Type": "application/json", "X-Api-Key": api_key},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=120) as resp:
            body = resp.read().decode("utf-8", "replace")
            ok = 200 <= resp.status < 300
    except Exception as e:
        history[-1]["status"] = f"incerto: {e}"
        save_json_atomic(hist_path, history)
        return False, f"Envio sem resposta: {e}"

    history[-1]["status"] = "enviado" if ok else f"falha: {body[:80]}"
    save_json_atomic(hist_path, history)
    return ok, body[:200]