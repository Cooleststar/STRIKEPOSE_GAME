// Shared leaderboard pieces: the name-matching rule, time format, the board view, and its live data.
// The board data is fetched once, then kept current by the server's WebSocket broadcast
// (sent after every score submit and every admin save) and by this screen's own submit response.
const Leaderboard = (() => {
    const MAX_NAME_LENGTH = 20;
    const MAX_SCORE = 400;
    const MEDALS = ["🥇", "🥈", "🥉"];

    // Same rule as the backend: trim, then lowercase
    const nameKey = name => (name || "").trim().toLowerCase();

    // "3:45 PM" if set today, otherwise "11/18 3:45 PM"
    function formatTime(ts) {
        if (!ts) return "";
        const d = new Date(ts * 1000);
        const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
        const now = new Date();
        const today = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() &&
            d.getDate() === now.getDate();
        return today ? time : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
    }

    // ---------- Live data ----------

    let entries = [];
    const listeners = new Set();

    function set(top) {
        entries = Array.isArray(top) ? top : [];
        listeners.forEach(fn => fn());
    }

    function refresh() {
        fetch("/leaderboard").then(res => res.json()).then(data => set(data.top)).catch(() => {});
    }

    let started = false;
    function start() {
        if (started) return;
        started = true;
        const connect = () => {
            const proto = location.protocol === "https:" ? "wss:" : "ws:";
            const ws = new WebSocket(`${proto}//${location.host}/ws`);
            ws.onopen = refresh;  // (re)load the board on every (re)connect, in case a broadcast was missed
            ws.onmessage = e => {
                try {
                    const msg = JSON.parse(e.data);
                    if (msg.topic === "leaderboard") set(msg.top);
                } catch (err) {}
            };
            ws.onclose = () => setTimeout(connect, 2000);
        };
        connect();
    }

    // ---------- View: used on both the idle and the results screen ----------

    class View {
        constructor(el) {
            this.el = el;
            this.ownName = "";
            el.classList.add("lb");
            el.innerHTML = '<div class="lb-heading">LEADERBOARD</div><ol class="lb-list"></ol>';
            this.list = el.querySelector(".lb-list");
            listeners.add(() => this.draw());
            this.draw();
        }

        setOwnName(name) {
            this.ownName = name || "";
            this.draw();
        }

        draw() {
            const own = nameKey(this.ownName);
            this.el.hidden = entries.length === 0;
            this.list.replaceChildren(...entries.slice(0, 10).map((entry, i) => {
                const row = document.createElement("li");
                row.className = "lb-row" + (own && nameKey(entry.name) === own ? " lb-own" : "");
                const cells = [
                    ["lb-pos", MEDALS[i] || `#${i + 1}`],
                    ["lb-name", entry.name],
                    ["lb-time", formatTime(entry.ts)],
                    ["lb-score", entry.score],
                ];
                for (const [cls, text] of cells) {
                    const span = document.createElement("span");
                    span.className = cls;
                    span.textContent = text;
                    if (cls === "lb-name") span.title = entry.name;
                    row.appendChild(span);
                }
                return row;
            }));
        }
    }

    return { MAX_NAME_LENGTH, MAX_SCORE, nameKey, formatTime, set, start, View };
})();
