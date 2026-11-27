// "Brainrot mode": over-the-top visual reactions (no sound). Each effect has its own switch in Settings.
//   burst   - point scored: emoji explosion + a big slammed-in word
//   shake   - the whole screen shakes on every hit/miss (harder with a streak)
//   streaks - "DOUBLE W", "ON FIRE"... for points in a row
//   miss    - a missed round: a big "L", skull rain, grey flash
//   flap    - 67 round: "6" and "7" fly out of the player's hands on every rep, "AURA FARMED" at the target
//   arcade  - 67 round: arcade-game effects on the video that build up as the timer runs out
// Everything is emoji/text in one full-screen layer; elements remove themselves when their animation ends.
const Brainrot = (() => {
    const enabled = { burst: true, shake: true, streaks: true, miss: true, flap: true, arcade: true };
    const MAX_ELEMENTS = 400;  // safety cap so a long streak can't pile up thousands of nodes

    const HIT_EMOJI = ["💀", "🔥", "🗿", "😭", "💯", "👑", "🥶", "🐐", "✨", "⚡", "😎", "🤯", "🚀", "🎉", "🏆", "💥"];
    const MISS_EMOJI = ["💀", "😭", "🥀", "😬", "🫠"];
    const HIT_WORDS = ["W", "+1000 AURA", "SIGMA", "HUGE W", "LET HIM COOK 🔥", "GOATED 🐐", "NO CAP", "BASED",
        "CERTIFIED W", "MAIN CHARACTER", "+67 AURA", "W RIZZ", "ABSOLUTE CINEMA", "BUSSIN"];
    const MISS_WORDS = ["L", "💀", "BRUH", "NOT THE VIBE", "SKILL ISSUE", "IT'S SO OVER", "MASSIVE L", "PUT THE FRIES IN THE BAG"];
    const STREAK_WORDS = { 2: "DOUBLE W", 3: "ON FIRE 🔥", 4: "AURA OVERLOAD", 5: "UNSTOPPABLE 🗿" };
    const pick = list => list[Math.floor(Math.random() * list.length)];
    const rand = (min, max) => min + Math.random() * (max - min);

    let layer = null;
    function getLayer() {
        if (!layer) {
            layer = document.createElement("div");
            layer.className = "fx-layer";
            layer.setAttribute("aria-hidden", "true");
            document.body.appendChild(layer);
        }
        return layer;
    }

    // One flying element; removed when its animation finishes
    function spawn(text, cls, keyframes, options, size) {
        const host = getLayer();
        if (host.childElementCount >= MAX_ELEMENTS) return;
        const el = document.createElement("div");
        el.className = "fx " + cls;
        el.textContent = text;
        if (size) el.style.fontSize = `${size}px`;
        host.appendChild(el);
        // Big words (e.g. "PUT THE FRIES IN THE BAG") shrink to fit 92% of the screen width
        if (el.classList.contains("fx-word") || el.classList.contains("fx-arcade")) {
            const maxWidth = innerWidth * 0.92;
            for (let i = 0; i < 4 && el.offsetWidth > maxWidth; i++) {  // letter spacing doesn't scale, so repeat
                el.style.fontSize = `${parseFloat(getComputedStyle(el).fontSize) * maxWidth / el.offsetWidth * 0.98}px`;
            }
        }
        // fill "both": delayed elements wait at their start frame instead of showing at 0,0
        el.animate(keyframes, { fill: "both", ...options }).onfinish = () => el.remove();
    }

    // ---------- Particles (emoji, flying 6/7s) ----------
    // Drawn on one <canvas>: each emoji is rendered once into a cached sprite, then just stamped every frame.
    // (Hundreds of separate animated DOM elements made the browser stop painting - and so froze the camera
    // feed - for up to a second on every point.)
    const MAX_PARTICLES = 600;
    const SPRITE_PX = 128;  // sprites are drawn at this size and scaled
    const particles = [];
    const sprites = new Map();
    let canvas = null, ctx = null, dpr = 1, rafId = 0;

    function cubicBezier(x1, y1, x2, y2) {
        const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3;
        return x => {
            let lo = 0, hi = 1, t = x;
            for (let i = 0; i < 20; i++) { if (at(x1, x2, t) < x) lo = t; else hi = t; t = (lo + hi) / 2; }
            return at(y1, y2, t);
        };
    }
    const EASE_BURST = cubicBezier(0.15, 0.8, 0.3, 1);
    const EASE_DIGIT = cubicBezier(0.2, 0.8, 0.4, 1);
    const EASE_IN = cubicBezier(0.42, 0, 1, 1);

    function sizeCanvas() {
        dpr = Math.min(window.devicePixelRatio || 1, 2);
        canvas.width = Math.round(innerWidth * dpr);
        canvas.height = Math.round(innerHeight * dpr);
    }

    function getCanvas() {
        if (!canvas) {
            canvas = document.createElement("canvas");
            canvas.className = "fx-canvas";
            getLayer().appendChild(canvas);
            ctx = canvas.getContext("2d");
            sizeCanvas();
            window.addEventListener("resize", sizeCanvas);
        }
        return canvas;
    }

    // kind "emoji": plain text; kind "digit": bold accent-coloured number with a black outline (like .fx-digit)
    function sprite(text, kind) {
        const key = kind + "|" + text;
        if (sprites.has(key)) return sprites.get(key);
        const px = SPRITE_PX * dpr, pad = px * 0.15;
        const c = document.createElement("canvas"), g = c.getContext("2d");
        const family = getComputedStyle(document.body).fontFamily;
        const font = `${kind === "digit" ? "900 " : ""}${px}px ${family}, "Segoe UI Emoji", "Apple Color Emoji", "Noto Color Emoji", sans-serif`;
        g.font = font;
        c.width = Math.ceil(g.measureText(text).width + pad * 2);
        c.height = Math.ceil(px * 1.2 + pad * 2);
        g.font = font;  // resizing a canvas resets its state
        g.textAlign = "center";
        g.textBaseline = "middle";
        if (kind === "digit") {
            g.lineJoin = "round";
            g.lineWidth = px * 0.06;
            g.strokeStyle = "#000";
            g.strokeText(text, c.width / 2, c.height / 2);
            g.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim() || "#00d06c";
        }
        g.fillText(text, c.width / 2, c.height / 2);
        const s = { img: c, scale: 1 / (SPRITE_PX * dpr) };  // multiply by the font size (CSS px) to get the draw scale
        sprites.set(key, s);
        return s;
    }

    // frames: [{x, y, s (scale), r (deg), o (opacity), offset}], x/y = centre in CSS px.
    // Same timing rules as element.animate: the easing applies to the whole run, frames are linear in between,
    // and during the delay the particle waits at its first frame.
    function particle(text, kind, size, frames, duration, easing, delay = 0) {
        if (particles.length >= MAX_PARTICLES) return;
        frames.forEach((f, i) => { if (f.offset === undefined) f.offset = i === 0 ? 0 : i === frames.length - 1 ? 1 : null; });
        particles.push({ sprite: sprite(text, kind), size, frames, duration, easing, start: performance.now() + delay });
        getCanvas();
        if (!rafId) rafId = requestAnimationFrame(drawParticles);
    }

    function frameAt(frames, p) {
        let i = 1;
        while (i < frames.length - 1 && p > frames[i].offset) i++;
        const a = frames[i - 1], b = frames[i];
        const k = b.offset > a.offset ? (p - a.offset) / (b.offset - a.offset) : 1;
        const mix = key => a[key] + (b[key] - a[key]) * k;
        return { x: mix("x"), y: mix("y"), s: mix("s"), r: mix("r"), o: mix("o") };
    }

    function drawParticles(now) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        for (let i = particles.length - 1; i >= 0; i--) {
            const pt = particles[i];
            const t = (now - pt.start) / pt.duration;
            if (t >= 1) { particles.splice(i, 1); continue; }
            const f = frameAt(pt.frames, pt.easing(Math.max(0, t)));
            if (f.o <= 0) continue;
            const scale = f.s * pt.size * pt.sprite.scale * dpr, rad = f.r * Math.PI / 180;
            const cos = Math.cos(rad) * scale, sin = Math.sin(rad) * scale;
            ctx.setTransform(cos, sin, -sin, cos, f.x * dpr, f.y * dpr);
            ctx.globalAlpha = Math.min(1, f.o);
            const img = pt.sprite.img;
            ctx.drawImage(img, -img.width / 2, -img.height / 2);
        }
        ctx.globalAlpha = 1;
        rafId = particles.length ? requestAnimationFrame(drawParticles) : 0;
        if (!rafId) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); }
    }

    function burstFrom(x, y, count, emoji, minSize, maxSize, spread) {
        for (let i = 0; i < count; i++) {
            const angle = rand(0, Math.PI * 2);
            const dist = rand(0.25, 1) * spread;
            const size = rand(minSize, maxSize);
            const spin = rand(-720, 720);
            const dx = Math.cos(angle) * dist, dy = Math.sin(angle) * dist;
            particle(pick(emoji), "emoji", size, [
                { x, y, s: 0.2, r: 0, o: 1 },
                { x: x + dx, y: y + dy, s: 1.2, r: spin, o: 1, offset: 0.7 },
                { x: x + dx * 1.15, y: y + dy * 1.15 + 120, s: 0.9, r: spin * 1.3, o: 0 },
            ], rand(1100, 1900), EASE_BURST);
        }
    }

    // A big word slammed into the middle of the screen
    function slam(text, cls, delay = 0) {
        const x = innerWidth / 2 + rand(-0.18, 0.18) * innerWidth;
        const y = innerHeight * rand(0.3, 0.55);
        const tilt = rand(-14, 14);
        spawn(text, "fx-word " + cls, [
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(4) rotate(${tilt * 2}deg)`, opacity: 0 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(0.9) rotate(${tilt}deg)`, opacity: 1, offset: 0.15 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(1.15) rotate(${-tilt}deg)`, opacity: 1, offset: 0.3 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(1) rotate(${tilt}deg)`, opacity: 1, offset: 0.75 },
            { transform: `translate(${x}px, ${y - 80}px) translate(-50%, -50%) scale(1.4) rotate(${tilt}deg)`, opacity: 0 },
        ], { duration: 1600, delay, easing: "ease-out" });
    }

    function shake(strength) {
        if (!enabled.shake || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
        const s = Math.min(60, strength);
        const frames = [];
        for (let i = 0; i < 12; i++) {
            const k = 1 - i / 12;
            frames.push({ transform: `translate(${rand(-s, s) * k}px, ${rand(-s, s) * k}px) rotate(${rand(-3, 3) * k}deg)` });
        }
        frames.push({ transform: "none" });
        document.body.animate(frames, { duration: 650, easing: "linear" });
    }

    // ---------- Events ----------

    function hit(streak) {
        const level = Math.min(streak, 8);
        if (enabled.burst) {
            const cx = innerWidth / 2, cy = innerHeight / 2;
            const spread = Math.max(innerWidth, innerHeight) * 0.6;
            burstFrom(cx, cy, 45 + level * 15, HIT_EMOJI, 36, 110, spread);
            // Extra bursts from the corners on a streak
            if (level >= 2) {
                burstFrom(0, innerHeight, 15 + level * 5, HIT_EMOJI, 30, 80, spread);
                burstFrom(innerWidth, innerHeight, 15 + level * 5, HIT_EMOJI, 30, 80, spread);
            }
            slam(pick(HIT_WORDS), "fx-word-hit");
        }
        if (enabled.streaks && streak >= 2) {
            slam(STREAK_WORDS[streak] || `x${streak} STREAK 🔥`, "fx-word-streak", 350);
        }
        shake(18 + level * 6);
    }

    function miss() {
        if (enabled.miss) {
            // Big word dropping from the top with a bounce
            const x = innerWidth / 2, word = pick(MISS_WORDS);
            spawn(word, "fx-word fx-word-miss", [
                { transform: `translate(${x}px, -30vh) translate(-50%, -50%) rotate(-8deg)`, opacity: 1 },
                { transform: `translate(${x}px, 45vh) translate(-50%, -50%) rotate(6deg)`, opacity: 1, offset: 0.3 },
                { transform: `translate(${x}px, 38vh) translate(-50%, -50%) rotate(-4deg)`, opacity: 1, offset: 0.4 },
                { transform: `translate(${x}px, 45vh) translate(-50%, -50%) rotate(0deg)`, opacity: 1, offset: 0.5 },
                { transform: `translate(${x}px, 45vh) translate(-50%, -50%) rotate(0deg)`, opacity: 1, offset: 0.85 },
                { transform: `translate(${x}px, 60vh) translate(-50%, -50%) rotate(10deg)`, opacity: 0 },
            ], { duration: 1800, easing: "ease-in" });
            // Skull rain
            for (let i = 0; i < 60; i++) {
                const left = rand(0, innerWidth), size = rand(30, 90);
                particle(pick(MISS_EMOJI), "emoji", size, [
                    { x: left, y: -100, s: 1, r: 0, o: 1 },
                    { x: left + rand(-80, 80), y: innerHeight + 100, s: 1, r: rand(-360, 360), o: 0.9 },
                ], rand(1200, 2600), EASE_IN, rand(0, 700));
            }
            // Grey flash on the camera feed
            const feed = document.getElementById("video-feed");
            if (feed) feed.animate([{ filter: "grayscale(1) contrast(1.4)" }, { filter: "grayscale(1) contrast(1.4)", offset: 0.6 }, { filter: "none" }],
                { duration: 700 });
        }
        shake(22);
    }

    // 67 round: numbers fly out of the wrists (screen coordinates; falls back to the bottom centre)
    let nextDigit = "6";
    function flapReps(count, wrists) {
        if (!enabled.flap) return;
        const sources = wrists && wrists.length ? wrists : [[innerWidth / 2, innerHeight * 0.8]];
        for (let i = 0; i < Math.min(count, 8); i++) {
            const [x, y] = sources[i % sources.length];
            const digit = nextDigit;
            nextDigit = nextDigit === "6" ? "7" : "6";
            const dx = rand(-260, 260), dy = rand(-320, -140), size = rand(60, 130);
            particle(digit, "digit", size, [
                { x, y, s: 0.3, r: 0, o: 1 },
                { x: x + dx, y: y + dy, s: 1.2, r: rand(-60, 60), o: 1, offset: 0.6 },
                { x: x + dx * 1.2, y: y + dy * 0.6 + 200, s: 0.8, r: rand(-120, 120), o: 0 },
            ], rand(900, 1400), EASE_DIGIT);
        }
    }

    function auraFarmed() {
        if (!enabled.flap) return;
        slam("AURA FARMED 👑", "fx-word-streak");
        burstFrom(innerWidth / 2, innerHeight / 2, 80, ["6", "7", "👑", "🔥", "✨"], 40, 120, Math.max(innerWidth, innerHeight) * 0.7);
        shake(30);
    }

    // ---------- 67 round: arcade effects that build up as the flapping timer runs out ----------
    //   (the time before the last 5 s is split into thirds)
    //   level 1 (first third)  scanlines, vignette, neon border, punchier colours, POWER bar
    //   level 2 (second third) + zoom pulse to a beat, speed lines, hue cycling
    //   level 3 (last third)   + red/cyan colour split, glitch jolts
    //   level 4 (last 5 s)     + red alarm, HURRY UP! band, giant 5-4-3-2-1 with a flash, then TIME!
    // Only CSS on the existing feed <img> and overlays: the camera frames and pose detection are untouched.
    const ARCADE_LEVELS = ["arcade-l1", "arcade-l2", "arcade-l3", "arcade-l4"];
    let arcadeEl = null, arcadeOn = false, arcadeLastLeft = null, glitchTimer = null;
    const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

    function arcadeLayer() {
        if (arcadeEl) return arcadeEl;
        arcadeEl = document.createElement("div");
        arcadeEl.className = "arcade";
        arcadeEl.setAttribute("aria-hidden", "true");
        arcadeEl.innerHTML = `
            <div class="arc-speed"></div>
            <div class="arc-scan"></div>
            <div class="arc-alarm"></div>
            <div class="arc-border"></div>
            <div class="arc-flash"></div>
            <div class="arc-power"><div class="arc-power-label">POWER</div>
                <div class="arc-power-track"><div class="arc-power-fill"></div></div></div>
            <div class="arc-hurry"><span>${"HURRY UP! ★ ".repeat(12)}</span></div>
            <svg width="0" height="0" style="position:absolute">
                <filter id="arc-chroma" color-interpolation-filters="sRGB">
                    <feColorMatrix in="SourceGraphic" type="matrix" values="1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0" result="red"/>
                    <feOffset in="red" dx="9" result="redShift"/>
                    <feColorMatrix in="SourceGraphic" type="matrix" values="0 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 1 0" result="cyan"/>
                    <feOffset in="cyan" dx="-9" result="cyanShift"/>
                    <feBlend in="redShift" in2="cyanShift" mode="screen"/>
                </filter>
            </svg>`;
        document.body.appendChild(arcadeEl);
        return arcadeEl;
    }

    function arcadeFlash() {
        if (calm()) return;
        arcadeLayer().querySelector(".arc-flash").animate([{ opacity: 0.85 }, { opacity: 0 }], { duration: 350, easing: "ease-out" });
    }

    // Big arcade text fixed in the centre (5-4-3-2-1, TIME!)
    function arcadeSlam(text, cls) {
        const x = innerWidth / 2, y = innerHeight * 0.45;
        spawn(text, "fx-arcade " + cls, [
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(3.5)`, opacity: 0 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(0.92)`, opacity: 1, offset: 0.18 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(1.06)`, opacity: 1, offset: 0.32 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(1)`, opacity: 1, offset: 0.7 },
            { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(0.6)`, opacity: 0 },
        ], { duration: 950, easing: "ease-out" });
    }

    // Random glitch jolts on the feed (level 3+): a quick shift + colour twist, about every 0.6 s
    function startGlitch() {
        if (glitchTimer || calm()) return;
        const feed = document.getElementById("video-feed");
        const jolt = () => {
            if (!feed) return;
            feed.animate([
                { translate: `${rand(-40, 40)}px ${rand(-14, 14)}px`, filter: `url(#arc-chroma) saturate(2.4) hue-rotate(${rand(60, 300)}deg) contrast(1.4)` },
                { translate: `${rand(-20, 20)}px 0px`, filter: `url(#arc-chroma) saturate(2) hue-rotate(${rand(0, 360)}deg)`, offset: 0.5 },
                { translate: "0px 0px" },
            ], { duration: rand(110, 200) });
            glitchTimer = setTimeout(jolt, rand(350, 850));
        };
        glitchTimer = setTimeout(jolt, 300);
    }

    function stopGlitch() {
        clearTimeout(glitchTimer);
        glitchTimer = null;
    }

    function arcade(data) {
        if (!enabled.arcade) return arcadeStop(false);
        const el = arcadeLayer();
        const total = Math.max(1, data.flap_seconds || 20), left = data.flap_time_left;
        // Last 5 s = level 4; the time before that is split into thirds for levels 1-3
        const used = (total - left) / Math.max(1, total - 5);
        const level = left <= 5 ? 4 : used < 1 / 3 ? 1 : used < 2 / 3 ? 2 : 3;

        arcadeOn = true;
        document.body.classList.add("arcade-on");
        document.body.classList.toggle("arcade-calm", calm());
        ARCADE_LEVELS.forEach((cls, i) => document.body.classList.toggle(cls, i < level));
        if (level >= 3) startGlitch(); else stopGlitch();

        // POWER bar: reps towards the target
        const power = Math.min(1, data.flap_reps / Math.max(1, data.flap_target));
        el.querySelector(".arc-power-fill").style.width = `${power * 100}%`;
        el.querySelector(".arc-power").classList.toggle("is-max", power >= 1);
        el.querySelector(".arc-power-label").textContent = power >= 1 ? "MAX POWER!" : "POWER";

        // Final countdown: each of 5-4-3-2-1 once, with a flash
        if (left !== arcadeLastLeft && left >= 1 && left <= 5) {
            arcadeSlam(String(left), "fx-arcade-digit");
            arcadeFlash();
        }
        arcadeLastLeft = left;
    }

    // Clears everything. `timeUp`: the round just ran out, so stamp "TIME!" on the way out.
    function arcadeStop(timeUp = true) {
        if (!arcadeOn) return;
        const ending = timeUp && arcadeLastLeft !== null && arcadeLastLeft <= 1;
        arcadeOn = false;
        arcadeLastLeft = null;
        stopGlitch();
        document.body.classList.remove("arcade-on", "arcade-calm", ...ARCADE_LEVELS);
        if (ending && enabled.arcade) {
            arcadeSlam("TIME!", "fx-arcade-time");
            arcadeFlash();
        }
    }

    // Render every sprite while the page is idle, so the first point doesn't pay for it
    let warmed = false;
    function warmUp() {
        if (warmed) return;
        warmed = true;
        const idle = window.requestIdleCallback || (fn => setTimeout(fn, 500));
        idle(() => {
            getCanvas();
            [...new Set([...HIT_EMOJI, ...MISS_EMOJI, "6", "7"])].forEach(t => sprite(t, "emoji"));
            ["6", "7"].forEach(t => sprite(t, "digit"));
        });
    }

    function setEnabled(settings) {
        warmUp();
        if (!settings) return;
        for (const key of Object.keys(enabled)) {
            if (typeof settings[key] === "boolean") enabled[key] = settings[key];
        }
    }

    return { hit, miss, flapReps, auraFarmed, arcade, arcadeStop, setEnabled };
})();
