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

    function burstFrom(x, y, count, emoji, minSize, maxSize, spread) {
        for (let i = 0; i < count; i++) {
            const angle = rand(0, Math.PI * 2);
            const dist = rand(0.25, 1) * spread;
            const size = rand(minSize, maxSize);
            const spin = rand(-720, 720);
            spawn(pick(emoji), "fx-emoji", [
                { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(0.2) rotate(0deg)`, opacity: 1 },
                { transform: `translate(${x + Math.cos(angle) * dist}px, ${y + Math.sin(angle) * dist}px) translate(-50%, -50%) scale(1.2) rotate(${spin}deg)`, opacity: 1, offset: 0.7 },
                { transform: `translate(${x + Math.cos(angle) * dist * 1.15}px, ${y + Math.sin(angle) * dist * 1.15 + 120}px) translate(-50%, -50%) scale(0.9) rotate(${spin * 1.3}deg)`, opacity: 0 },
            ], { duration: rand(1100, 1900), easing: "cubic-bezier(.15,.8,.3,1)" }, size);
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
                spawn(pick(MISS_EMOJI), "fx-emoji", [
                    { transform: `translate(${left}px, -100px) rotate(0deg)`, opacity: 1 },
                    { transform: `translate(${left + rand(-80, 80)}px, ${innerHeight + 100}px) rotate(${rand(-360, 360)}deg)`, opacity: 0.9 },
                ], { duration: rand(1200, 2600), delay: rand(0, 700), easing: "ease-in" }, size);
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
            spawn(digit, "fx-digit", [
                { transform: `translate(${x}px, ${y}px) translate(-50%, -50%) scale(0.3) rotate(0deg)`, opacity: 1 },
                { transform: `translate(${x + dx}px, ${y + dy}px) translate(-50%, -50%) scale(1.2) rotate(${rand(-60, 60)}deg)`, opacity: 1, offset: 0.6 },
                { transform: `translate(${x + dx * 1.2}px, ${y + dy * 0.6 + 200}px) translate(-50%, -50%) scale(0.8) rotate(${rand(-120, 120)}deg)`, opacity: 0 },
            ], { duration: rand(900, 1400), easing: "cubic-bezier(.2,.8,.4,1)" }, size);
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

    function setEnabled(settings) {
        if (!settings) return;
        for (const key of Object.keys(enabled)) {
            if (typeof settings[key] === "boolean") enabled[key] = settings[key];
        }
    }

    return { hit, miss, flapReps, auraFarmed, arcade, arcadeStop, setEnabled };
})();
