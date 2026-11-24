// "Brainrot mode": over-the-top visual reactions (no sound). Each effect has its own switch in Settings.
//   burst   - point scored: emoji explosion + a big slammed-in word
//   shake   - the whole screen shakes on every hit/miss (harder with a streak)
//   streaks - "DOUBLE W", "ON FIRE"... for points in a row
//   miss    - a missed round: a big "L", skull rain, grey flash
//   flap    - 67 round: "6" and "7" fly out of the player's hands on every rep, "AURA FARMED" at the target
//   titles  - a title on the results screen based on the score
// Everything is emoji/text in one full-screen layer; elements remove themselves when their animation ends.
const Brainrot = (() => {
    const enabled = { burst: true, shake: true, streaks: true, miss: true, flap: true, titles: true };
    const MAX_ELEMENTS = 400;  // safety cap so a long streak can't pile up thousands of nodes

    const HIT_EMOJI = ["💀", "🔥", "🗿", "😭", "💯", "👑", "🥶", "🐐", "✨", "⚡", "😎", "🤯", "🚀", "🎉", "🏆", "💥"];
    const MISS_EMOJI = ["💀", "😭", "🥀", "😬", "🫠"];
    const HIT_WORDS = ["W", "+1000 AURA", "SIGMA", "HUGE W", "LET HIM COOK 🔥", "GOATED 🐐", "NO CAP", "BASED",
        "CERTIFIED W", "MAIN CHARACTER", "+67 AURA", "W RIZZ", "ABSOLUTE CINEMA", "BUSSIN"];
    const MISS_WORDS = ["L", "💀", "BRUH", "NOT THE VIBE", "SKILL ISSUE", "IT'S SO OVER", "MASSIVE L", "NPC MOVE"];
    const STREAK_WORDS = { 2: "DOUBLE W", 3: "ON FIRE 🔥", 4: "AURA OVERLOAD", 5: "UNSTOPPABLE 🗿" };
    const TITLES = [  // [minimum fraction of rounds won, title]
        [1, "AURA FARMER 👑"], [0.8, "Main Character ✨"], [0.6, "Lowkey Goated 🐐"],
        [0.4, "Mid but Trying 😤"], [0.2, "Lowkey Cooked 🍳"], [0, "NPC 🧍"],
    ];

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

    function title(points, total) {
        if (!enabled.titles || !total) return "";
        const ratio = points / total;
        return TITLES.find(([min]) => ratio >= min)[1];
    }

    function setEnabled(settings) {
        if (!settings) return;
        for (const key of Object.keys(enabled)) {
            if (typeof settings[key] === "boolean") enabled[key] = settings[key];
        }
    }

    return { hit, miss, flapReps, auraFarmed, title, setEnabled };
})();
