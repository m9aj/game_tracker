let allGames = [];
let statsData = {};
let statusFilter = "All";
let searchQuery = "";
let sortBy = "title_asc";
let viewMode = "cards";
let libraryMode = "all";

function matchesLibraryMode(g) {
    if (libraryMode === "vr") return Boolean(g.is_vr);
    if (libraryMode === "flatscreen") return !g.is_vr;
    return true;
}
let wishlistItems = null;
let wishlistLoading = false;
let wishlistError = "";
let wishlistSort = "priority";
let wishlistSaleOnly = false;

function getTodayStr() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
}

function escapeHtml(str) {
    return String(str || "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;");
}

function formatDate(d) {
    if (!d) return "-";
    const parts = d.split("-");
    if (parts.length !== 3) return d;
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${months[parseInt(parts[1], 10) - 1]} ${parseInt(parts[2], 10)}, ${parts[0]}`;
}

function formatHours(mins) {
    const m = Number(mins || 0);
    return m > 0 ? `${(m / 60).toFixed(1)}h` : "-";
}

function steamCoverUrl(appId) {
    return appId ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${appId}/header.jpg` : "";
}

function renderStars(rating) {
    if (!rating) return "";
    return "★".repeat(rating) + "☆".repeat(5 - rating);
}

async function fetchGames() {
    const res = await fetch("/api/games");
    const data = await res.json();
    allGames = data.games || [];
    statsData = data.stats || {};
    renderStats();
    renderGames();
}

function renderStats() {
    const strip = document.getElementById("stats-strip");
    const s = statsData;
    const modeGames = allGames.filter(matchesLibraryMode);
    const active = modeGames.filter(g => !g.hidden);
    const hiddenCount = modeGames.length - active.length;
    const upNextCount = active.filter(g => g.up_next).length;
    const curYear = String(s.current_year || new Date().getFullYear());

    const cards = [
        { label: "Total Games", value: active.length },
        { label: "Playing", value: active.filter(g => g.status === "Playing").length },
        { label: "Completed", value: active.filter(g => g.status === "Completed").length },
        { label: "Backlog", value: active.filter(g => g.status === "Backlog").length },
        { label: `Completed (${curYear})`, value: active.filter(g => g.status === "Completed" && (g.completed_date || "").startsWith(curYear)).length },
        { label: "Playthroughs", value: active.reduce((acc, g) => acc + Number(g.play_count || 0), 0) },
    ];
    strip.innerHTML = cards.map(c => `
        <div class="stat-card">
            <div class="stat-label">${escapeHtml(c.label)}</div>
            <div class="stat-value">${c.value}</div>
        </div>
    `).join("");

    const vrCount = allGames.filter(g => !g.hidden && g.is_vr).length;
    const vrBtn = document.getElementById("btn-mode-vr");
    if (vrBtn) vrBtn.textContent = vrCount > 0 ? `VR (${vrCount})` : "VR";

    const nextPill = document.getElementById("pill-next");
    if (nextPill) {
        nextPill.textContent = upNextCount > 0 ? `Next (${upNextCount})` : "Next";
    }
    const hiddenPill = document.getElementById("pill-hidden");
    if (hiddenPill) {
        hiddenPill.textContent = hiddenCount > 0 ? `Hidden (${hiddenCount})` : "Hidden";
    }
}

function getFilteredSortedGames() {
    const q = searchQuery.trim().toLowerCase();
    let list = allGames.filter(g => {
        if (!matchesLibraryMode(g)) return false;
        const isHidden = Boolean(g.hidden);
        if (statusFilter === "Hidden") {
            if (!isHidden) return false;
        } else if (statusFilter === "UpNext") {
            if (isHidden || !g.up_next) return false;
        } else {
            if (isHidden) return false;
            if (statusFilter !== "All" && g.status !== statusFilter) return false;
        }
        if (q) {
            const hay = `${g.title} ${g.notes || ""}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    const dateDesc = (a, b, key) => (b[key] || "").localeCompare(a[key] || "");
    list.sort((a, b) => {
        switch (sortBy) {
            case "title_asc": return a.title.localeCompare(b.title);
            case "purchase_desc": return dateDesc(a, b, "purchase_date");
            case "started_desc": return dateDesc(a, b, "started_date");
            case "completed_desc": return dateDesc(a, b, "completed_date");
            case "play_count_desc": return (b.play_count || 0) - (a.play_count || 0);
            case "playtime_desc": return (b.playtime_minutes || 0) - (a.playtime_minutes || 0);
            case "rating_desc": return (b.rating || 0) - (a.rating || 0);
            default: return (b.updated_at || "").localeCompare(a.updated_at || "");
        }
    });
    return list;
}

async function handleCoverError(imgEl, title, appId) {
    if (appId && !imgEl.dataset.fallbackTried) {
        imgEl.dataset.fallbackTried = "1";
        try {
            const res = await fetch(`/api/steam/cover/${appId}`);
            const data = await res.json();
            if (data.cover_url && data.cover_url !== imgEl.src) {
                imgEl.src = data.cover_url;
                const g = allGames.find(x => String(x.steam_app_id) === String(appId));
                if (g) g.cover_url = data.cover_url;
                return;
            }
        } catch (e) {}
    }
    const fallback = document.createElement("div");
    fallback.className = "game-cover-fallback";
    fallback.textContent = title;
    imgEl.replaceWith(fallback);
}

function renderByYearView(container) {
    const q = searchQuery.trim().toLowerCase();
    const completed = allGames.filter(g => {
        if (!matchesLibraryMode(g)) return false;
        if (g.hidden || g.status !== "Completed") return false;
        if (q) {
            const hay = `${g.title} ${g.notes || ""}`.toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    });

    if (completed.length === 0) {
        container.innerHTML = `<div class="empty-state">No completed games found.</div>`;
        return;
    }

    const groups = {};
    for (const g of completed) {
        const yr = g.completed_date && /^\d{4}/.test(g.completed_date) ? g.completed_date.slice(0, 4) : "No Date";
        if (!groups[yr]) groups[yr] = [];
        groups[yr].push(g);
    }

    const years = Object.keys(groups).sort((a, b) => {
        if (a === "No Date") return 1;
        if (b === "No Date") return -1;
        return Number(b) - Number(a);
    });

    container.innerHTML = `<div class="year-groups-wrap">${years.map(yr => {
        const list = groups[yr].sort((a, b) => {
            const dc = (b.completed_date || "").localeCompare(a.completed_date || "");
            return dc !== 0 ? dc : a.title.localeCompare(b.title);
        });
        return `
            <section class="year-group-section">
                <div class="year-group-header">
                    <h2 class="year-heading">${yr}</h2>
                    <span class="year-count-badge">${list.length} completed</span>
                </div>
                <div class="year-games-grid">
                    ${list.map(g => {
                        const cover = g.cover_url || steamCoverUrl(g.steam_app_id);
                        return `
                            <div class="year-game-item">
                                ${cover
                                    ? `<img class="year-game-thumb" src="${cover}" alt="${escapeHtml(g.title)}" loading="lazy" data-title="${escapeHtml(g.title)}" data-appid="${g.steam_app_id || ""}" onerror="handleCoverError(this, this.dataset.title, this.dataset.appid)">`
                                    : `<div class="year-game-thumb-fallback">${escapeHtml(g.title)}</div>`}
                                <div class="year-game-info">
                                    <button type="button" class="game-title-btn year-game-title" onclick="openEditModal(${g.id})" title="${escapeHtml(g.title)}">${escapeHtml(g.title)}</button>
                                    <div class="year-game-meta">
                                        <span>${g.completed_date ? formatDate(g.completed_date) : "No date"}</span>
                                        ${g.playtime_minutes > 0 ? `<span>${formatHours(g.playtime_minutes)}</span>` : ""}
                                        ${g.play_count > 1 ? `<span>${g.play_count}x</span>` : ""}
                                        ${g.rating ? `<span class="rating-stars">${renderStars(g.rating)}</span>` : ""}
                                    </div>
                                </div>
                            </div>
                        `;
                    }).join("")}
                </div>
            </section>
        `;
    }).join("")}</div>`;
}

function renderGames() {
    const container = document.getElementById("games-container");
    if (viewMode === "years") {
        renderByYearView(container);
        return;
    }
    if (viewMode === "wishlist") {
        renderWishlistView(container);
        return;
    }
    const games = getFilteredSortedGames();

    if (games.length === 0) {
        container.innerHTML = `<div class="empty-state">No games match your current filter. Click <strong>+ Add Game</strong> or run <strong>Steam Sync</strong> to get started.</div>`;
        return;
    }

    if (viewMode === "table") {
        container.innerHTML = `
            <div class="table-wrap">
                <table>
                    <thead>
                        <tr>
                            <th>Game</th>
                            <th>Status</th>
                            <th>Purchased</th>
                            <th>Started</th>
                            <th>Completed</th>
                            <th>Play Count</th>
                            <th>Playtime</th>
                            <th>Rating</th>
                            <th>Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${games.map(g => `
                            <tr>
                                <td>
                                    <button type="button" class="game-title-btn table-title-btn" onclick="openEditModal(${g.id})">${escapeHtml(g.title)}</button>
                                </td>
                                <td>
                                    <select class="card-status-select status-${g.status}" onchange="quickStatusChange(${g.id}, this.value)">
                                        ${["Backlog", "Playing", "Completed", "Paused", "Dropped"].map(s => `<option value="${s}" ${g.status === s ? "selected" : ""}>${s}</option>`).join("")}
                                    </select>
                                </td>
                                <td>${formatDate(g.purchase_date)}</td>
                                <td>${formatDate(g.started_date)}</td>
                                <td>${formatDate(g.completed_date)}</td>
                                <td>
                                    <span class="play-count-box">
                                        <strong>${g.play_count}</strong>
                                        <button class="btn btn-secondary btn-sm" onclick="incrementPlay(${g.id})">+1</button>
                                    </span>
                                </td>
                                <td>${formatHours(g.playtime_minutes)}</td>
                                <td><span class="rating-stars">${renderStars(g.rating)}</span></td>
                                <td>
                                    <div class="quick-actions">
                                        <button class="btn-next-toggle ${g.up_next ? "active" : ""}" onclick="toggleNext(${g.id})" title="${g.up_next ? "Remove from Up Next" : "Mark as Up Next"}">${g.up_next ? "&#9733; Next" : "&#9734; Next"}</button>
                                        ${!g.started_date ? `<button class="btn btn-secondary btn-sm" onclick="startToday(${g.id})">Start</button>` : ""}
                                        ${g.status !== "Completed" ? `<button class="btn btn-secondary btn-sm" onclick="completeToday(${g.id})">Complete</button>` : ""}
                                        ${g.steam_app_id ? `<a class="btn btn-secondary btn-sm" href="https://store.steampowered.com/app/${g.steam_app_id}" target="_blank" rel="noopener">Steam</a>` : ""}
                                        ${g.hidden
                                            ? `<button class="btn btn-secondary btn-sm" onclick="unhideGame(${g.id})">Unhide</button>`
                                            : `<button class="btn btn-secondary btn-sm" onclick="hideGame(${g.id})">Hide</button>`}
                                        <button class="btn btn-danger btn-sm" onclick="deleteGame(${g.id})">Del</button>
                                    </div>
                                </td>
                            </tr>
                        `).join("")}
                    </tbody>
                </table>
            </div>
        `;
        return;
    }

    container.innerHTML = `<div class="games-grid">${games.map(g => {
        const cover = g.cover_url || steamCoverUrl(g.steam_app_id);
        return `
            <article class="game-card">
                <div class="game-cover">
                    ${cover
                        ? `<img src="${cover}" alt="${escapeHtml(g.title)}" loading="lazy" data-title="${escapeHtml(g.title)}" data-appid="${g.steam_app_id || ""}" onerror="handleCoverError(this, this.dataset.title, this.dataset.appid)">`
                        : `<div class="game-cover-fallback">${escapeHtml(g.title)}</div>`}
                    ${g.up_next ? `<span class="next-badge">&#9733; Up Next</span>` : ""}
                    ${g.is_vr ? `<span class="vr-badge">VR</span>` : ""}
                </div>
                <div class="game-body">
                    <div class="game-title-row">
                        <button type="button" class="game-title-btn" onclick="openEditModal(${g.id})" title="Edit game">${escapeHtml(g.title)}</button>
                        <span class="status-badge status-${g.status}">${g.status}</span>
                    </div>

                    <div class="game-dates">
                        <div><div class="date-label">Purchased</div><div class="date-val">${formatDate(g.purchase_date)}</div></div>
                        <div><div class="date-label">Started</div><div class="date-val">${formatDate(g.started_date)}</div></div>
                        <div><div class="date-label">Completed</div><div class="date-val">${formatDate(g.completed_date)}</div></div>
                    </div>

                    <div class="game-meta-row">
                        <div class="play-count-box">
                            <span>Plays: <strong>${g.play_count}</strong></span>
                            <button class="btn btn-secondary btn-sm" onclick="incrementPlay(${g.id})">+1</button>
                        </div>
                        <span>Time: <strong>${formatHours(g.playtime_minutes)}</strong></span>
                        ${g.rating ? `<span class="rating-stars">${renderStars(g.rating)}</span>` : ""}
                    </div>

                    ${g.notes ? `<p class="game-notes" title="${escapeHtml(g.notes)}">${escapeHtml(g.notes)}</p>` : ""}

                    ${(!g.started_date || g.status !== "Completed") ? `
                    <div class="game-quick-row">
                        ${!g.started_date ? `<button class="btn btn-secondary btn-sm" onclick="startToday(${g.id})">Start Today</button>` : ""}
                        ${g.status !== "Completed" ? `<button class="btn btn-secondary btn-sm btn-complete-today" onclick="completeToday(${g.id})">Complete Today</button>` : ""}
                    </div>` : ""}

                    <div class="game-actions">
                        <select class="card-status-select status-${g.status}" onchange="quickStatusChange(${g.id}, this.value)" aria-label="Change status">
                            ${["Backlog", "Playing", "Completed", "Paused", "Dropped"].map(s => `<option value="${s}" ${g.status === s ? "selected" : ""}>${s}</option>`).join("")}
                        </select>
                        <div class="card-right-actions">
                            <button type="button" class="btn-next-toggle ${g.up_next ? "active" : ""}" onclick="toggleNext(${g.id})" title="${g.up_next ? "Remove from Up Next" : "Mark as Up Next"}">${g.up_next ? "&#9733; Next" : "&#9734; Next"}</button>
                            <div class="card-menu-wrap">
                                <button type="button" class="btn btn-secondary btn-sm card-menu-btn" onclick="toggleCardMenu(event, ${g.id})" aria-label="More actions">&#9662;</button>
                                <div class="card-menu-dropdown" id="card-menu-${g.id}">
                                    ${g.steam_app_id ? `<a class="card-menu-item" href="https://store.steampowered.com/app/${g.steam_app_id}" target="_blank" rel="noopener">Steam Page &#8599;</a>` : ""}
                                    <button type="button" class="card-menu-item" onclick="toggleVr(${g.id})">${g.is_vr ? "Remove VR" : "Mark as VR"}</button>
                                    ${g.hidden
                                        ? `<button type="button" class="card-menu-item" onclick="unhideGame(${g.id})">Unhide</button>`
                                        : `<button type="button" class="card-menu-item" onclick="hideGame(${g.id})">Hide</button>`}
                                    <button type="button" class="card-menu-item danger" onclick="deleteGame(${g.id})">Delete</button>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>
            </article>
        `;
    }).join("")}</div>`;
}

async function incrementPlay(id) {
    await fetch(`/api/games/${id}/increment-play`, { method: "POST" });
    fetchGames();
}

async function toggleNext(id) {
    await fetch(`/api/games/${id}/toggle-next`, { method: "POST" });
    fetchGames();
}

async function toggleVr(id) {
    await fetch(`/api/games/${id}/toggle-vr`, { method: "POST" });
    fetchGames();
}

async function startToday(id) {
    await fetch(`/api/games/${id}/start-today`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: getTodayStr() }),
    });
    fetchGames();
}

async function completeToday(id) {
    await fetch(`/api/games/${id}/complete-today`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: getTodayStr() }),
    });
    fetchGames();
}

async function quickStatusChange(id, newStatus) {
    const payload = { status: newStatus };
    if (["Playing", "Backlog", "Paused"].includes(newStatus)) {
        payload.completed_date = "";
    }
    if (newStatus === "Backlog") {
        payload.started_date = "";
    }
    await fetch(`/api/games/${id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
    });
    fetchGames();
}

function toggleCardMenu(e, id) {
    e.stopPropagation();
    const menu = document.getElementById(`card-menu-${id}`);
    const wasOpen = menu && menu.classList.contains("open");
    document.querySelectorAll(".card-menu-dropdown.open").forEach(el => el.classList.remove("open"));
    if (menu && !wasOpen) {
        menu.classList.add("open");
    }
}

async function hideGame(id) {
    await fetch(`/api/games/${id}/hide`, { method: "POST" });
    fetchGames();
}

async function unhideGame(id) {
    await fetch(`/api/games/${id}/unhide`, { method: "POST" });
    fetchGames();
}

async function deleteGame(id) {
    const g = allGames.find(x => x.id === id);
    if (!confirm(`Delete "${g ? g.title : "this game"}"?`)) return;
    await fetch(`/api/games/${id}`, { method: "DELETE" });
    fetchGames();
}

function showModal(id) {
    const el = document.getElementById(id);
    el.style.display = "flex";
    el.setAttribute("aria-hidden", "false");
}

function hideModal(id) {
    const el = document.getElementById(id);
    el.style.display = "none";
    el.setAttribute("aria-hidden", "true");
}

function updateCoverPreview(appId) {
    const wrap = document.getElementById("cover-preview-wrap");
    const img = document.getElementById("cover-preview-img");
    if (appId) {
        img.src = steamCoverUrl(appId);
        wrap.style.display = "block";
    } else {
        wrap.style.display = "none";
    }
}

function openAddModal() {
    document.getElementById("game-modal-title").textContent = "Add Game";
    document.getElementById("game-form").reset();
    document.getElementById("game-id").value = "";
    document.getElementById("game-play-count").value = "0";
    document.getElementById("game-playtime-hours").value = "0";
    document.getElementById("game-is-vr").checked = libraryMode === "vr";
    document.getElementById("steam-lookup-results").style.display = "none";
    updateCoverPreview("");
    showModal("game-modal");
}

function openEditModal(id) {
    const g = allGames.find(x => x.id === id);
    if (!g) return;
    document.getElementById("game-modal-title").textContent = "Edit Game";
    document.getElementById("game-id").value = g.id;
    document.getElementById("game-title").value = g.title || "";
    document.getElementById("game-app-id").value = g.steam_app_id || "";
    document.getElementById("game-status").value = g.status || "Backlog";
    document.getElementById("game-purchase-date").value = g.purchase_date || "";
    document.getElementById("game-started-date").value = g.started_date || "";
    document.getElementById("game-completed-date").value = g.completed_date || "";
    document.getElementById("game-play-count").value = g.play_count ?? 0;
    document.getElementById("game-playtime-hours").value = ((g.playtime_minutes || 0) / 60).toFixed(1);
    document.getElementById("game-rating").value = g.rating || "";
    document.getElementById("game-is-vr").checked = Boolean(g.is_vr);
    document.getElementById("game-notes").value = g.notes || "";
    document.getElementById("steam-lookup-results").style.display = "none";
    updateCoverPreview(g.steam_app_id);
    showModal("game-modal");
}

document.addEventListener("DOMContentLoaded", () => {
    fetchGames();

    document.querySelectorAll("#library-mode-toggle .toggle-btn").forEach(btn => {
        btn.addEventListener("click", () => {
            libraryMode = btn.dataset.mode;
            document.querySelectorAll("#library-mode-toggle .toggle-btn").forEach(b => b.classList.toggle("active", b === btn));
            renderStats();
            renderGames();
        });
    });

    document.getElementById("btn-detect-vr").addEventListener("click", async () => {
        const banner = document.getElementById("steam-sync-status");
        banner.className = "status-banner ok";
        banner.textContent = "Scanning Steam store metadata for VR-only games...";
        banner.style.display = "block";
        const res = await fetch("/api/steam/detect-vr", { method: "POST" });
        const data = await res.json();
        if (!res.ok) {
            banner.className = "status-banner err";
            banner.textContent = data.detail || "VR detection failed.";
            return;
        }
        banner.textContent = `Checked ${data.checked} Steam games: ${data.vr_detected} VR-only found (${data.updated} newly tagged).`;
        fetchGames();
    });

    document.getElementById("search-input").addEventListener("input", e => {
        searchQuery = e.target.value;
        renderGames();
    });

    document.getElementById("status-pills").addEventListener("click", e => {
        const btn = e.target.closest(".pill");
        if (!btn) return;
        document.querySelectorAll(".pill").forEach(p => p.classList.remove("active"));
        btn.classList.add("active");
        statusFilter = btn.dataset.status;
        renderGames();
    });

    document.getElementById("sort-select").addEventListener("change", e => {
        sortBy = e.target.value;
        renderGames();
    });

    function setViewMode(mode, btnId) {
        viewMode = mode;
        ["btn-view-cards", "btn-view-table", "btn-view-years", "btn-view-wishlist"].forEach(id => {
            document.getElementById(id).classList.toggle("active", id === btnId);
        });
        if (mode === "wishlist" && wishlistItems === null && !wishlistLoading) {
            fetchWishlist(false);
        }
        renderGames();
    }

    document.getElementById("btn-view-cards").addEventListener("click", () => setViewMode("cards", "btn-view-cards"));
    document.getElementById("btn-view-table").addEventListener("click", () => setViewMode("table", "btn-view-table"));
    document.getElementById("btn-view-years").addEventListener("click", () => setViewMode("years", "btn-view-years"));
    document.getElementById("btn-view-wishlist").addEventListener("click", () => setViewMode("wishlist", "btn-view-wishlist"));

    document.getElementById("btn-add-game").addEventListener("click", openAddModal);
    document.getElementById("btn-close-game-modal").addEventListener("click", () => hideModal("game-modal"));
    document.getElementById("btn-cancel-game").addEventListener("click", () => hideModal("game-modal"));

    document.getElementById("game-app-id").addEventListener("input", e => updateCoverPreview(e.target.value.trim()));

    document.getElementById("game-started-date").addEventListener("change", e => {
        const statusEl = document.getElementById("game-status");
        if (e.target.value && statusEl.value === "Backlog") statusEl.value = "Playing";
    });
    document.getElementById("game-completed-date").addEventListener("change", e => {
        const statusEl = document.getElementById("game-status");
        if (e.target.value) statusEl.value = "Completed";
    });
    document.getElementById("game-status").addEventListener("change", e => {
        if (["Playing", "Backlog", "Paused"].includes(e.target.value)) {
            document.getElementById("game-completed-date").value = "";
        }
        if (e.target.value === "Backlog") {
            document.getElementById("game-started-date").value = "";
        }
    });
    document.addEventListener("click", () => {
        document.querySelectorAll(".card-menu-dropdown.open").forEach(el => el.classList.remove("open"));
    });

    document.getElementById("btn-steam-lookup").addEventListener("click", async () => {
        const q = document.getElementById("game-title").value.trim();
        const box = document.getElementById("steam-lookup-results");
        if (!q) return;
        box.innerHTML = `<div class="lookup-item">Searching Steam...</div>`;
        box.style.display = "block";
        try {
            const res = await fetch(`/api/steam/search?q=${encodeURIComponent(q)}`);
            const data = await res.json();
            const items = data.results || [];
            if (items.length === 0) {
                box.innerHTML = `<div class="lookup-item">No matches found.</div>`;
                return;
            }
            box.innerHTML = items.map(it => `
                <div class="lookup-item" data-appid="${it.app_id}" data-name="${escapeHtml(it.name)}">
                    <img src="${it.tiny_image}" alt="">
                    <span>${escapeHtml(it.name)} <small style="color: var(--text-muted);">(${it.app_id})</small></span>
                </div>
            `).join("");
            box.querySelectorAll(".lookup-item[data-appid]").forEach(el => {
                el.addEventListener("click", () => {
                    document.getElementById("game-title").value = el.dataset.name;
                    document.getElementById("game-app-id").value = el.dataset.appid;
                    updateCoverPreview(el.dataset.appid);
                    box.style.display = "none";
                });
            });
        } catch (err) {
            box.innerHTML = `<div class="lookup-item">Lookup failed.</div>`;
        }
    });

    document.getElementById("game-form").addEventListener("submit", async e => {
        e.preventDefault();
        const id = document.getElementById("game-id").value;
        const hours = parseFloat(document.getElementById("game-playtime-hours").value || "0");
        const payload = {
            title: document.getElementById("game-title").value.trim(),
            steam_app_id: document.getElementById("game-app-id").value.trim() || null,
            status: document.getElementById("game-status").value,
            purchase_date: document.getElementById("game-purchase-date").value,
            started_date: document.getElementById("game-started-date").value,
            completed_date: document.getElementById("game-completed-date").value,
            play_count: parseInt(document.getElementById("game-play-count").value || "0", 10),
            playtime_minutes: Math.round(hours * 60),
            rating: document.getElementById("game-rating").value || null,
            is_vr: document.getElementById("game-is-vr").checked ? 1 : 0,
            notes: document.getElementById("game-notes").value.trim(),
        };
        const res = await fetch(id ? `/api/games/${id}` : "/api/games", {
            method: id ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
        });
        if (!res.ok) {
            const err = await res.json();
            alert(err.detail || "Failed to save game.");
            return;
        }
        hideModal("game-modal");
        fetchGames();
    });

    document.getElementById("btn-settings").addEventListener("click", async () => {
        document.getElementById("steam-sync-status").style.display = "none";
        document.getElementById("achievements-fill-status").style.display = "none";
        document.getElementById("import-status").style.display = "none";
        document.getElementById("import-file-input").value = "";
        const res = await fetch("/api/settings/steam");
        const cfg = await res.json();
        document.getElementById("steam-id-input").value = cfg.steam_id || "";
        document.getElementById("steam-key-input").value = "";
        document.getElementById("steam-key-status").textContent = cfg.has_api_key ? "(saved)" : "";
        showModal("settings-modal");
    });
    document.getElementById("btn-close-settings-modal").addEventListener("click", () => hideModal("settings-modal"));

    async function saveSteamCfg() {
        const res = await fetch("/api/settings/steam", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                steam_id: document.getElementById("steam-id-input").value.trim(),
                steam_api_key: document.getElementById("steam-key-input").value.trim(),
            }),
        });
        return res.json();
    }

    document.getElementById("btn-save-steam").addEventListener("click", async () => {
        const banner = document.getElementById("steam-sync-status");
        const cfg = await saveSteamCfg();
        document.getElementById("steam-key-status").textContent = cfg.has_api_key ? "(saved)" : "";
        banner.className = "status-banner ok";
        banner.textContent = "Steam settings saved.";
        banner.style.display = "block";
    });

    document.getElementById("btn-run-steam-sync").addEventListener("click", async () => {
        const banner = document.getElementById("steam-sync-status");
        banner.className = "status-banner ok";
        banner.textContent = "Syncing with Steam...";
        banner.style.display = "block";
        await saveSteamCfg();
        const res = await fetch("/api/steam/sync", { method: "POST" });
        const data = await res.json();
        if (!res.ok) {
            banner.className = "status-banner err";
            banner.textContent = data.detail || "Steam sync failed.";
            return;
        }
        banner.className = "status-banner ok";
        banner.textContent = `Synced ${data.total_steam_games} Steam games (${data.added} added, ${data.updated} updated).`;
        fetchGames();
    });

    document.getElementById("btn-fill-achievements").addEventListener("click", async () => {
        const banner = document.getElementById("achievements-fill-status");
        const fillCompleted = document.getElementById("chk-fill-completed").checked;
        banner.className = "status-banner ok";
        banner.textContent = "Checking Steam achievement timestamps (this may take a few seconds)...";
        banner.style.display = "block";
        const res = await fetch("/api/steam/fill-achievement-dates", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ fill_completed: fillCompleted }),
        });
        const data = await res.json();
        if (!res.ok) {
            banner.className = "status-banner err";
            banner.textContent = data.detail || "Failed to fetch achievement dates.";
            return;
        }
        banner.className = "status-banner ok";
        banner.textContent = `Checked ${data.checked} played game(s): updated ${data.updated}, ${data.no_achievements} had no achievements.`;
        fetchGames();
    });

    document.getElementById("import-file-input").addEventListener("change", async e => {
        const file = e.target.files[0];
        if (!file) return;
        const banner = document.getElementById("import-status");
        const fd = new FormData();
        fd.append("file", file);
        const res = await fetch("/api/import", { method: "POST", body: fd });
        const data = await res.json();
        if (!res.ok) {
            banner.className = "status-banner err";
            banner.textContent = data.detail || "Import failed.";
            banner.style.display = "block";
            return;
        }
        banner.className = "status-banner ok";
        banner.textContent = `Imported: ${data.added} added, ${data.updated} updated, ${data.skipped} skipped.`;
        banner.style.display = "block";
        fetchGames();
    });

    document.querySelectorAll(".modal-overlay").forEach(ov => {
        ov.addEventListener("click", e => {
            if (e.target === ov) hideModal(ov.id);
        });
    });
});


async function fetchWishlist(forceRefresh = false) {
    wishlistLoading = true;
    wishlistError = "";
    if (viewMode === "wishlist") renderGames();
    try {
        const res = await fetch(`/api/steam/wishlist${forceRefresh ? "?refresh=1" : ""}`);
        const data = await res.json();
        if (!res.ok) {
            throw new Error(data.detail || "Failed to load Steam wishlist.");
        }
        wishlistItems = data.items || [];
    } catch (err) {
        wishlistError = err.message || "Failed to load Steam wishlist.";
    } finally {
        wishlistLoading = false;
        if (viewMode === "wishlist") renderGames();
    }
}

function openAddFromWishlist(appId, title) {
    openAddModal();
    document.getElementById("game-title").value = title || "";
    document.getElementById("game-app-id").value = appId ? String(appId) : "";
    document.getElementById("game-status").value = "Backlog";
    updateCoverPreview(appId ? String(appId) : "");
}

function renderWishlistView(container) {
    if (wishlistLoading && wishlistItems === null) {
        container.innerHTML = `<div class="empty-state">Loading Steam wishlist...</div>`;
        return;
    }
    if (wishlistError) {
        container.innerHTML = `<div class="empty-state">${escapeHtml(wishlistError)} <button class="btn btn-secondary btn-sm" onclick="fetchWishlist(true)">Retry</button></div>`;
        return;
    }
    const items = wishlistItems || [];
    const onSaleTotal = items.filter(x => (x.discount_pct || 0) > 0).length;
    const q = searchQuery.trim().toLowerCase();

    let filtered = items.filter(it => {
        if (wishlistSaleOnly && !(it.discount_pct > 0)) return false;
        if (q && !(it.title || "").toLowerCase().includes(q)) return false;
        return true;
    });

    filtered = [...filtered].sort((a, b) => {
        switch (wishlistSort) {
            case "date_added":
                return (b.date_added || "").localeCompare(a.date_added || "");
            case "title":
                return (a.title || "").localeCompare(b.title || "");
            case "discount":
                return (b.discount_pct || 0) - (a.discount_pct || 0) || (a.title || "").localeCompare(b.title || "");
            case "price_asc": {
                const pa = a.price_cents ?? 99999999;
                const pb = b.price_cents ?? 99999999;
                return pa - pb || (a.title || "").localeCompare(b.title || "");
            }
            case "priority":
            default: {
                const ra = a.priority > 0 ? a.priority : 999999;
                const rb = b.priority > 0 ? b.priority : 999999;
                return ra - rb || (b.date_added || "").localeCompare(a.date_added || "");
            }
        }
    });

    const toolbar = `
        <div class="wishlist-toolbar">
            <div class="wishlist-summary">
                <strong>${items.length}</strong> wishlisted &middot; <strong>${onSaleTotal}</strong> on sale
                ${filtered.length !== items.length ? ` &middot; showing <strong>${filtered.length}</strong>` : ""}
            </div>
            <div class="wishlist-controls">
                <button type="button" class="btn btn-secondary btn-sm btn-sale-filter ${wishlistSaleOnly ? "active" : ""}" onclick="wishlistSaleOnly = !wishlistSaleOnly; renderGames();">On Sale (${onSaleTotal})</button>
                <select class="wishlist-select" onchange="wishlistSort = this.value; renderGames();" aria-label="Sort wishlist">
                    <option value="priority" ${wishlistSort === "priority" ? "selected" : ""}>Sort: Priority</option>
                    <option value="date_added" ${wishlistSort === "date_added" ? "selected" : ""}>Sort: Date Added</option>
                    <option value="title" ${wishlistSort === "title" ? "selected" : ""}>Sort: Title</option>
                    <option value="discount" ${wishlistSort === "discount" ? "selected" : ""}>Sort: Highest Discount</option>
                    <option value="price_asc" ${wishlistSort === "price_asc" ? "selected" : ""}>Sort: Price Low to High</option>
                </select>
                <button type="button" class="btn btn-secondary btn-sm" onclick="fetchWishlist(true)" ${wishlistLoading ? "disabled" : ""}>${wishlistLoading ? "Refreshing..." : "Refresh"}</button>
            </div>
        </div>
    `;

    if (filtered.length === 0) {
        container.innerHTML = toolbar + `<div class="empty-state">No wishlist games match your current filter.</div>`;
        return;
    }

    const cardsHtml = filtered.map(it => {
        const hasSale = (it.discount_pct || 0) > 0;
        const reviewText = it.review_label
            ? `${it.review_label}${it.review_pct != null ? ` (${it.review_pct}%)` : ""}`
            : "";
        return `
            <article class="game-card">
                <div class="game-cover">
                    <img src="${escapeHtml(it.cover_url)}" alt="${escapeHtml(it.title)}" loading="lazy" data-title="${escapeHtml(it.title)}" data-appid="${it.app_id}" onerror="handleCoverError(this, this.dataset.title, this.dataset.appid)">
                    ${it.priority > 0 ? `<span class="rank-badge">#${it.priority}</span>` : ""}
                    ${hasSale ? `<span class="discount-badge">-${it.discount_pct}%</span>` : ""}
                </div>
                <div class="game-body">
                    <div class="game-title-row">
                        <a class="game-title-btn" href="${escapeHtml(it.store_url)}" target="_blank" rel="noopener">${escapeHtml(it.title)}</a>
                    </div>
                    <div class="wishlist-price-row">
                        ${hasSale && it.original_price ? `<span class="price-original">${escapeHtml(it.original_price)}</span>` : ""}
                        <span class="price-final ${hasSale ? "price-sale" : ""}">${escapeHtml(it.price || (it.is_coming_soon ? "Coming Soon" : "TBA"))}</span>
                    </div>
                    <div class="wishlist-meta">
                        ${it.release_date ? `<span>Release: ${escapeHtml(it.release_date)}</span>` : ""}
                        ${it.date_added ? `<span>Added: ${escapeHtml(it.date_added)}</span>` : ""}
                        ${reviewText ? `<span>Reviews: ${escapeHtml(reviewText)}</span>` : ""}
                    </div>
                    <div class="game-quick-row">
                        <a class="btn btn-secondary btn-sm" href="${escapeHtml(it.store_url)}" target="_blank" rel="noopener">Steam Page &#8599;</a>
                        <button type="button" class="btn btn-primary btn-sm btn-complete-today" onclick="openAddFromWishlist(${it.app_id}, decodeURIComponent('${encodeURIComponent(it.title)}'))">+ Add to Library</button>
                    </div>
                </div>
            </article>
        `;
    }).join("");

    container.innerHTML = toolbar + `<div class="games-grid">${cardsHtml}</div>`;
}
