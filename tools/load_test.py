"""30 students at once: 15 play solo typing fast (half their answers unlisted,
so each waits on a slow fake AI check), 15 sit in rooms polling state.
Measures how long a plain request (/healthz) and listed-answer checks take.

Run against tools/load_app.py:  python tools/load_test.py http://127.0.0.1:5050 30 30 60
(base URL, solo players, room players, seconds)."""
import json, os, random, statistics, sys, threading, time, urllib.request
BASE = sys.argv[1]
SOLO, ROOMERS, SECS = int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4])
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from brawlogy import content
lat = {"health": [], "listed": [], "unlisted": [], "poll": []}
errs = []
stop = time.time() + SECS

def req(path, body=None, cid="x"):
    data = json.dumps(body).encode() if body is not None else None
    r = urllib.request.Request(BASE + path, data=data, headers={"Content-Type": "application/json", "X-BL-Client": cid})
    t = time.time()
    with urllib.request.urlopen(r, timeout=90) as f:
        out = json.loads(f.read() or b"{}") if path != "/healthz" else {}
    return out, time.time() - t

def solo(i):
    cid = f"solo{i:06d}xxxx"
    try:
        while time.time() < stop:
            r, _ = req("/api/solo/round", {"pack": "animals"}, cid)
            if not r.get("ok"): errs.append(("round", r)); time.sleep(2); continue
            tok = r["token"]
            ts = []
            for j in range(8):
                listed = j % 2 == 0
                text = "dog" if listed else f"ok weird{i}x{j}{random.randint(0,10**9)}"
                def one(text=text, listed=listed):
                    try:
                        _, d = req("/api/solo/check", {"token": tok, "text": text}, cid)
                        lat["listed" if listed else "unlisted"].append(d)
                    except Exception as e: errs.append(("check", repr(e)))
                th = threading.Thread(target=one); th.start(); ts.append(th)
                time.sleep(1.2)  # a fast typist
            for th in ts: th.join()
    except Exception as e:
        errs.append(("solo", repr(e)))

def roomer(code, pid, tok):
    while time.time() < stop:
        try:
            _, d = req(f"/api/rooms/{code}/state?pid={pid}&token={tok}&v=0")
            lat["poll"].append(d)
        except Exception as e: errs.append(("poll", repr(e)))
        time.sleep(1)

def health():
    while time.time() < stop:
        try:
            _, d = req("/healthz"); lat["health"].append(d)
        except Exception as e: errs.append(("health", repr(e)))
        time.sleep(0.5)

threads = [threading.Thread(target=solo, args=(i,)) for i in range(SOLO)]
# rooms of up to 15, joined over HTTP, then polled
seats = []
for r in range(0, ROOMERS, 15):
    h, _ = req("/api/rooms", {"name": f"Host{r}", "avatar": 1}, f"host{r:08d}")
    seats.append((h["code"], h["pid"], h["token"]))
    for k in range(1, min(15, ROOMERS - r)):
        j, _ = req(f"/api/rooms/{h['code']}/join", {"name": f"Kid{r}x{k}", "avatar": 2}, f"kid{r}x{k:06d}")
        seats.append((h["code"], j["pid"], j["token"]))
threads += [threading.Thread(target=roomer, args=s) for s in seats]
threads.append(threading.Thread(target=health))
[t.start() for t in threads]; [t.join() for t in threads]
for k, v in lat.items():
    if v: print(f"{k:9s} n={len(v):4d} median={statistics.median(v):.2f}s p95={sorted(v)[int(len(v)*.95)-1]:.2f}s max={max(v):.2f}s")
print("errors:", len(errs), errs[:5])
