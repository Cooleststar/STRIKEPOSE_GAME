// Photobooth gallery: shows the game's photo strips from the backend (app.py) on any PC on the network.
// Left: filmstrip. Centre: preview. Right: QR, background colour, time taken, download and delete.
// It runs unattended, so errors go in a dismissible banner, never alert().
(() => {
    const BACKEND_PORT = 1336;        // app.py; type "ip:port" in the box to use another port
    const POLL_MS = 5000;
    const POLL_TIMEOUT_MS = 4000;
    const CONNECT_TIMEOUT_MS = 5000;
    const SWATCHES = ["#ffffff", "#f6dade", "#dbe8dd", "#dbe4ef", "#f2ebe1"];
    const IP_KEY = "galleryServerIp";
    const THEME_KEY = "galleryTheme";

    const $ = id => document.getElementById(id);

    let server = "";                  // "ip" or "ip:port" as typed
    let base = "";                    // http://ip:port
    let photos = [];                  // newest first, from GET /photos
    let selected = null;              // filename
    let listSignature = "";
    let pollTimer = null;
    let pollSeq = 0;
    let recolouring = false;
    let deleteArmed = false;
    let deleteTimer = null;
    let qrUrlShown = null;

    // ---------- Small helpers ----------

    const store = {
        get(key) { try { return localStorage.getItem(key); } catch (e) { return null; } },
        set(key, value) { try { localStorage.setItem(key, value); } catch (e) { /* private mode */ } },
    };

    function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), timeoutMs);
        return fetch(url, { ...options, signal: ctrl.signal })
            .catch(err => { throw err.name === "AbortError" ? new Error("Timed out") : err; })
            .finally(() => clearTimeout(timer));
    }

    async function api(path, options = {}, timeoutMs = 15000) {
        const res = await fetchWithTimeout(base + path, options, timeoutMs);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.message || `Server error ${res.status}`);
        return data;
    }

    const sendJson = (method, path, body, timeoutMs) => api(path, {
        method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    }, timeoutMs);

    function showError(message) {
        $("banner-text").textContent = message;
        $("banner").hidden = false;
    }
    $("banner-close").addEventListener("click", () => { $("banner").hidden = true; });

    const photoUrl = p => `${base}/photos/${encodeURIComponent(p.filename)}?v=${Math.round(p.mtime * 1000)}`;
    const current = () => photos.find(p => p.filename === selected) || null;
    const pad = n => String(n).padStart(2, "0");
    const hhmm = ms => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };

    function baseFor(ip) {
        const host = ip.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
        return "http://" + (/:\d+$/.test(host) ? host : `${host}:${BACKEND_PORT}`);
    }

    // ---------- Theme: follows the OS until the user picks one ----------

    function applyTheme(theme) {
        if (theme) document.documentElement.dataset.theme = theme;
        else delete document.documentElement.dataset.theme;
        const dark = theme ? theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
        $("theme-toggle").textContent = dark ? "☀️ Light" : "🌙 Dark";
    }
    $("theme-toggle").addEventListener("click", () => {
        const dark = document.documentElement.dataset.theme
            ? document.documentElement.dataset.theme === "dark"
            : matchMedia("(prefers-color-scheme: dark)").matches;
        const next = dark ? "light" : "dark";
        store.set(THEME_KEY, next);
        applyTheme(next);
    });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => applyTheme(store.get(THEME_KEY)));
    applyTheme(store.get(THEME_KEY));

    // ---------- Connect screen ----------

    async function connect(ip) {
        const err = $("connect-error");
        err.hidden = true;
        $("connect-btn").disabled = true;
        const target = baseFor(ip);
        try {
            const res = await fetchWithTimeout(target + "/photos", {}, CONNECT_TIMEOUT_MS);
            if (!res.ok) throw new Error();
            const list = await res.json();
            if (!Array.isArray(list)) throw new Error();
            server = ip.trim();
            base = target;
            store.set(IP_KEY, server);
            photos = [];
            selected = null;
            listSignature = "";
            showGallery();
            applyList(list, true);
            setLive(true);
            startPolling();
        } catch (e) {
            err.textContent = "Could not connect. Check the IP and make sure the backend is running.";
            err.hidden = false;
        } finally {
            $("connect-btn").disabled = false;
        }
    }

    $("connect-form").addEventListener("submit", e => {
        e.preventDefault();
        const ip = $("ip-input").value.trim();
        if (ip) connect(ip);
    });

    function showGallery() {
        $("connect-screen").hidden = true;
        $("gallery-screen").hidden = false;
    }

    $("change-server").addEventListener("click", () => {
        stopPolling();
        $("gallery-screen").hidden = true;
        $("connect-screen").hidden = false;
        $("connect-error").hidden = true;
        $("ip-input").value = server || "localhost";
        $("ip-input").focus();
        $("ip-input").select();
    });

    // ---------- Polling ----------

    function setLive(live) {
        const badge = $("status-badge");
        badge.textContent = `${live ? "Live" : "Disconnected"} · ${server}`;
        badge.classList.toggle("is-live", live);
        badge.classList.toggle("is-down", !live);
    }

    function startPolling() {
        stopPolling();
        pollTimer = setInterval(poll, POLL_MS);
    }

    function stopPolling() {
        clearInterval(pollTimer);
        pollTimer = null;
        pollSeq++;  // drop answers that are still on the way
    }

    async function poll() {
        const seq = ++pollSeq;
        try {
            const res = await fetchWithTimeout(base + "/photos", {}, POLL_TIMEOUT_MS);
            if (!res.ok) throw new Error();
            const list = await res.json();
            if (seq !== pollSeq) return;
            applyList(list, false);
            setLive(true);
        } catch (e) {
            if (seq === pollSeq) setLive(false);  // keep showing the list we have
        }
    }

    function applyList(list, first) {
        if (!Array.isArray(list)) return;
        const known = new Set(photos.map(p => p.filename));
        const fresh = list.filter(p => !known.has(p.filename));
        photos = list;
        // First load, new photos arrived, or the selected one was deleted elsewhere: show the newest
        if (!photos.length) selected = null;
        else if (first || fresh.length || !current()) selected = photos[0].filename;
        const signature = photos.map(p => `${p.filename}@${p.mtime}@${p.url}@${p.bg || ""}`).join("|");
        if (signature !== listSignature || first) {
            listSignature = signature;
            render();
        }
    }

    // ---------- Rendering ----------

    function render() {
        const count = photos.length;
        const idx = photos.findIndex(p => p.filename === selected);
        $("count").textContent = count ? `${idx + 1} of ${count}` : "0 of 0";
        $("layout").classList.toggle("is-empty", !count);
        $("empty").hidden = count > 0;
        $("side").hidden = !count;
        $("preview").hidden = !count;
        renderFilmstrip();
        if (!count) { qrUrlShown = null; return; }
        renderPreview();
        renderSide();
    }

    function renderFilmstrip() {
        const strip = $("filmstrip");
        strip.hidden = photos.length <= 1;
        $("layout").classList.toggle("no-film", strip.hidden);
        strip.replaceChildren(...photos.map(p => {
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = "thumb" + (p.filename === selected ? " is-selected" : "");
            btn.title = new Date(p.timestamp).toLocaleString();
            const img = document.createElement("img");
            img.src = photoUrl(p);
            img.alt = "";
            img.loading = "lazy";
            const time = document.createElement("span");
            time.textContent = hhmm(p.timestamp);
            btn.append(img, time);
            btn.addEventListener("click", () => select(p.filename));
            return btn;
        }));
        const active = strip.querySelector(".is-selected");
        if (active) active.scrollIntoView({ block: "nearest" });
    }

    function renderPreview() {
        const p = current();
        const img = $("preview");
        const src = photoUrl(p);
        if (img.dataset.src === src) return;
        img.dataset.src = src;
        img.classList.remove("is-shown");   // fade in once the new photo has loaded
        img.onload = () => img.classList.add("is-shown");
        img.onerror = () => { img.classList.add("is-shown"); showError("Could not load this photo."); };
        img.src = src;
    }

    function renderSide() {
        const p = current();
        renderQr(p);
        const bg = (p.bg || "#ffffff").toLowerCase();
        $("swatches").replaceChildren(...SWATCHES.map(c => {
            const b = document.createElement("button");
            b.type = "button";
            b.className = "swatch" + (c === bg ? " is-active" : "");
            b.style.background = c;
            b.title = c;
            b.setAttribute("aria-label", "Background " + c);
            b.disabled = recolouring;
            b.addEventListener("click", () => recolour(c));
            return b;
        }));
        const d = new Date(p.timestamp);
        $("taken").textContent = d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "long", year: "numeric" }) +
            " · " + d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
        $("delete-btn").disabled = recolouring;
        $("download-btn").disabled = false;
        disarmDelete();
    }

    // QR as large as fits the panel without scrolling (at least 140 px)
    // (#qr-wrap takes the panel's leftover height; the code is positioned inside it, so it doesn't size it)
    function qrSize() {
        const wrap = $("qr-wrap");
        return Math.max(140, Math.floor(Math.min(wrap.clientWidth, wrap.clientHeight)));
    }

    function renderQr(p, force = false) {
        const btn = $("qr-button");
        const url = p && p.url;
        $("qr-offline").hidden = !!url;
        btn.hidden = !url;
        $("qr-text").hidden = !url;
        if (!url) { qrUrlShown = null; btn.replaceChildren(); return; }
        const size = qrSize();
        const key = `${url}@${size}`;
        if (!force && qrUrlShown === key) return;
        qrUrlShown = key;
        const dpr = window.devicePixelRatio || 1;
        const canvas = StripLayout.qrCanvas(url, Math.round(size * dpr));
        canvas.style.width = canvas.style.height = size + "px";
        btn.replaceChildren(canvas);
    }

    window.addEventListener("resize", () => { if (current()) renderQr(current()); });

    function select(filename) {
        if (filename === selected) return;
        selected = filename;
        render();
    }

    function move(step) {
        if (!photos.length) return;
        const idx = photos.findIndex(p => p.filename === selected);
        const next = Math.min(photos.length - 1, Math.max(0, idx + step));
        select(photos[next].filename);
    }

    document.addEventListener("keydown", e => {
        if (!$("qr-overlay").hidden) {
            if (e.key === "Escape") closeBigQr();
            return;
        }
        if ($("gallery-screen").hidden || e.target.closest("input, textarea")) return;
        if (e.key === "ArrowLeft") { e.preventDefault(); move(-1); }
        else if (e.key === "ArrowRight") { e.preventDefault(); move(1); }
    });

    // ---------- Enlarged QR ----------

    $("qr-button").addEventListener("click", () => {
        const p = current();
        if (!p || !p.url) return;
        const size = Math.round(Math.min(window.innerWidth, window.innerHeight) * 0.72);
        const canvas = StripLayout.qrCanvas(p.url, Math.round(size * (window.devicePixelRatio || 1)));
        canvas.style.width = canvas.style.height = size + "px";
        $("qr-big").replaceChildren(canvas);
        $("qr-overlay").hidden = false;
    });

    function closeBigQr() { $("qr-overlay").hidden = true; }
    $("qr-overlay").addEventListener("click", closeBigQr);

    // ---------- Download ----------

    function blobDownload(blob, filename) {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
    }

    $("download-btn").addEventListener("click", async () => {
        const p = current();
        if (!p) return;
        const filename = p.filename;
        let handle = null;
        if (window.showSaveFilePicker) {
            try {
                // Ask first, while the click still counts as a user gesture
                handle = await window.showSaveFilePicker({
                    suggestedName: filename,
                    types: [{ description: "Image", accept: { "image/jpeg": [".jpg", ".jpeg"], "image/png": [".png"] } }],
                });
            } catch (err) {
                if (err.name === "AbortError") return;  // the user cancelled
                handle = null;                          // picker failed: fall back to a normal download
            }
        }
        try {
            const res = await fetchWithTimeout(photoUrl(p), {}, 20000);
            if (!res.ok) throw new Error(`Server error ${res.status}`);
            const blob = await res.blob();
            if (handle) {
                try {
                    const writable = await handle.createWritable();
                    await writable.write(blob);
                    await writable.close();
                    return;
                } catch (err) { /* fall through to the blob download */ }
            }
            blobDownload(blob, filename);
        } catch (err) {
            showError(`Download failed: ${err.message}`);
        }
    });

    // ---------- Delete (tap twice) ----------

    function disarmDelete() {
        deleteArmed = false;
        clearTimeout(deleteTimer);
        $("delete-btn").textContent = "Delete";
        $("delete-btn").classList.remove("is-armed");
    }

    $("delete-btn").addEventListener("click", async () => {
        const p = current();
        if (!p || recolouring) return;
        if (!deleteArmed) {
            deleteArmed = true;
            $("delete-btn").textContent = "Tap again to delete";
            $("delete-btn").classList.add("is-armed");
            deleteTimer = setTimeout(disarmDelete, 3000);
            return;
        }
        disarmDelete();
        try {
            await api("/photos/" + encodeURIComponent(p.filename), { method: "DELETE" });
            const idx = photos.findIndex(x => x.filename === p.filename);
            photos = photos.filter(x => x.filename !== p.filename);
            selected = photos.length ? photos[Math.min(idx, photos.length - 1)].filename : null;
            listSignature = "";
            render();
        } catch (err) {
            showError(`Could not delete the photo: ${err.message}`);
        }
    });

    // ---------- Recolour ----------

    function setRecolouring(on) {
        recolouring = on;
        $("busy").hidden = !on;
        $("swatches").querySelectorAll("button").forEach(b => { b.disabled = on; });
        $("delete-btn").disabled = on;
        if (on) disarmDelete();
    }

    async function recolour(colour) {
        const p = current();
        if (!p || recolouring) return;
        if ((p.bg || "#ffffff").toLowerCase() === colour) return;
        const filename = p.filename;
        setRecolouring(true);
        try {
            const { stripPhotos } = await api(`/photos/${encodeURIComponent(filename)}/strips`);
            if (!stripPhotos || !stripPhotos.length) {
                showError("No original photos stored for recolouring.");
                return;
            }
            // Same layout code and the settings saved with this photo, only the background changes
            const { canvas, qrBox } = await StripLayout.draw({
                photos: stripPhotos, poses: p.poses, bg: colour, name: p.name, score: p.score,
                total: p.total, timestamp: p.timestamp, logos: p.logos,
            }, "strip-assets/");
            const body = { bg: colour };
            if (p.url) {
                // ImgBB can't replace an image: upload the new one (without a QR yet), then draw the QR for its URL
                const { url } = await sendJson("POST", `/photos/${encodeURIComponent(filename)}/reupload`,
                    { image: canvas.toDataURL("image/jpeg", 0.92) }, 40000);
                StripLayout.drawQr(canvas, qrBox, url);
                body.url = url;
            }
            body.image = canvas.toDataURL("image/jpeg", 0.92);
            await sendJson("PUT", `/photos/${encodeURIComponent(filename)}`, body, 30000);
            // Update straight away; the next poll brings the server's copy
            const photo = photos.find(x => x.filename === filename);
            if (photo) {
                photo.bg = colour;
                if (body.url) photo.url = body.url;
                photo.mtime = Date.now() / 1000;
            }
            listSignature = "";
            if (selected === filename) render();
        } catch (err) {
            showError(`Could not change the colour: ${err.message}`);
        } finally {
            setRecolouring(false);
        }
    }

    // ---------- Start: reconnect to the last server ----------

    const savedIp = store.get(IP_KEY);
    if (savedIp) {
        $("ip-input").value = savedIp;
        connect(savedIp);
    } else {
        $("ip-input").focus();
    }
})();
