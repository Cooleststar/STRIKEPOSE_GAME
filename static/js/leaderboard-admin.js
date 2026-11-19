// Staff editor for the leaderboard, opened with "Edit Leaderboard…" in the settings panel.
// Loads EVERY entry; Save sends the whole list and the table is then replaced with what was really saved.
// No password (by request). Unsaved edits are dropped when the pop-up closes.
const LeaderboardAdmin = (() => {
    const $ = id => document.getElementById(id);
    let modal, tbody, emptyMsg, msg, saveBtn, clearBtn;
    let rows = [];  // [{name, score, ts}] - the table's contents
    let busy = false;
    let clearArmed = false, clearTimer = null;

    function postJson(url, body) {
        return fetch(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body || {}),
        }).then(res => res.json().catch(() => ({})).then(data => ({ ok: res.ok, data })));
    }

    function setMessage(text, type) {
        msg.textContent = text || "";
        msg.className = "admin-msg" + (type ? ` is-${type}` : "");
    }

    function setBusy(on) {
        busy = on;
        saveBtn.disabled = clearBtn.disabled = $("lb-add").disabled = on;
    }

    function disarmClear() {
        clearArmed = false;
        clearTimeout(clearTimer);
        clearBtn.textContent = "Clear leaderboard";
        clearBtn.classList.remove("is-armed");
    }

    function render() {
        emptyMsg.hidden = rows.length > 0;
        tbody.replaceChildren(...rows.map((row, i) => {
            const tr = document.createElement("tr");

            const name = document.createElement("input");
            name.className = "input";
            name.type = "text";
            name.maxLength = Leaderboard.MAX_NAME_LENGTH;
            name.value = row.name;
            name.setAttribute("aria-label", `Name, row ${i + 1}`);
            name.addEventListener("input", () => { row.name = name.value; });

            const score = document.createElement("input");
            score.className = "input";
            score.type = "number";
            score.min = 0;
            score.max = Leaderboard.MAX_SCORE;
            score.step = 1;
            score.value = row.score;
            score.setAttribute("aria-label", `Score, row ${i + 1}`);
            score.addEventListener("input", () => { row.score = score.value; });

            const del = document.createElement("button");
            del.type = "button";
            del.className = "icon-btn";
            del.textContent = "✕";
            del.setAttribute("aria-label", `Delete row ${i + 1}`);
            del.addEventListener("click", () => { rows.splice(i, 1); render(); });

            const cells = [name, score, document.createTextNode(Leaderboard.formatTime(row.ts)), del];
            cells.forEach((content, c) => {
                const td = document.createElement("td");
                if (c === 2) td.className = "lb-set";
                td.appendChild(content);
                tr.appendChild(td);
            });
            return tr;
        }));
    }

    function load() {
        rows = [];
        render();
        emptyMsg.hidden = true;
        setMessage("Loading…");
        setBusy(true);
        postJson("/leaderboard/admin/entries")
            .then(({ ok, data }) => {
                if (!ok) throw new Error();
                rows = data.entries.map(e => ({ ...e }));
                setMessage("");
                render();
            })
            .catch(() => setMessage("Could not reach the backend", "error"))
            .finally(() => setBusy(false));
    }

    function save(list) {
        if (busy) return;
        const entries = list.map(r => ({
            name: r.name,
            score: r.score === "" || r.score === null ? null : Number(r.score),
            ts: r.ts,
        }));
        setBusy(true);
        setMessage("Saving…");
        postJson("/leaderboard/admin/save", { entries })
            .then(({ ok, data }) => {
                if (!ok) return setMessage(data.message || "Could not save", "error");
                rows = data.entries.map(e => ({ ...e }));
                render();
                setMessage(data.truncated
                    ? `Saved - the list was trimmed to the top ${data.entries.length} entries.`
                    : "Saved", "success");
            })
            .catch(() => setMessage("Could not reach the backend", "error"))
            .finally(() => setBusy(false));
    }

    function open() {
        disarmClear();
        modal.hidden = false;
        load();
        $("lb-close").focus();
    }

    function close() {
        disarmClear();
        modal.hidden = true;
        rows = [];
    }

    function isOpen() {
        return modal && !modal.hidden;
    }

    function init() {
        modal = $("lb-modal");
        tbody = $("lb-tbody");
        emptyMsg = $("lb-empty");
        msg = $("lb-admin-msg");
        saveBtn = $("lb-save");
        clearBtn = $("lb-clear");

        $("lb-edit-btn").addEventListener("click", open);
        $("lb-close").addEventListener("click", close);
        modal.addEventListener("click", e => { if (e.target === modal) close(); });

        $("lb-add").addEventListener("click", () => {
            rows.push({ name: "", score: 0, ts: Math.floor(Date.now() / 1000) });
            render();
            tbody.lastElementChild.querySelector("input").focus();
        });
        saveBtn.addEventListener("click", () => save(rows));

        // Two taps: the first arms it for 3 seconds, the second saves an empty board
        clearBtn.addEventListener("click", () => {
            if (!clearArmed) {
                clearArmed = true;
                clearBtn.textContent = "Tap again to clear everything";
                clearBtn.classList.add("is-armed");
                clearTimer = setTimeout(disarmClear, 3000);
                return;
            }
            disarmClear();
            save([]);
        });
    }

    return { init, open, close, isOpen };
})();
