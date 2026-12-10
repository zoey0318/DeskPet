import { extension_settings } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';

const NAME = 'deskpet';
const BASE = new URL('.', import.meta.url).href;
const VERSION = 2;

/* ---------------------------------------------------------------
 * 資料結構
 * layer: { id, name, img, x, y, w, isFace, sway }
 *   x,y,w：佔桌寵畫布的百分比；陣列順序 = 前後順序（越後面越上層）
 *   img：'asset:<id>'（圖片庫）或檔名（extension/img/ 資料夾）或網址
 *   sway：null 或 { px, py, amp, dur, delay }（軸心%、角度、週期秒、延遲秒）
 * --------------------------------------------------------------- */
const DEFAULT_CONFIG = {
    aspect: 1.2,
    layers: [],
    expressions: { pat: '', press: '' },
    zones: { head: { x: 15, y: 0, w: 70, h: 40 }, body: { x: 15, y: 40, w: 70, h: 55 } },
    lines: {
        pat: ['嘿嘿～', '再摸一下嘛', '呼嚕嚕…'],
        press: ['呀！不要戳啦！', '痛痛痛！', '……幹嘛啦'],
        idle: ['在發呆中…', '你還在嗎？', '喵～', '今天也要加油喔'],
    },
    idleInterval: [60, 180],
    bubbleTime: 3.5,
};

const DEFAULT_SETTINGS = {
    version: VERSION,
    enabled: true,
    size: 260,
    mode: 'fixed', // fixed 固定在輸入框上方 | free 自由拖曳
    align: 'left',
    sideOffset: 10,
    bottomOffset: 0,
    freeX: null,
    freeY: null,
    sendIdle: false,
    sendInteract: false,
    assets: {}, // { id: { name, data(dataURL) } }
    config: DEFAULT_CONFIG,
};

const st = { hoverHead: false, pressed: false, idleTimer: null, bubbleTimer: null, patCooldown: 0, tab: 'library', sel: null, editorOpen: false };

/* ------------------------------ 小工具 ------------------------------ */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const round1 = (v) => Math.round(v * 10) / 10;
const uid = () => 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
const pick = (arr) => (arr && arr.length ? arr[Math.floor(Math.random() * arr.length)] : '');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
const save = () => saveSettingsDebounced();

function S() {
    let s = extension_settings[NAME];
    if (!s || s.version !== VERSION) {
        const old = s || {};
        s = extension_settings[NAME] = structuredClone(DEFAULT_SETTINGS);
        for (const k of ['enabled', 'size', 'align', 'sideOffset', 'bottomOffset', 'sendIdle', 'sendInteract']) {
            if (old[k] !== undefined) s[k] = old[k];
        }
    }
    return s;
}

function resolveImg(p) {
    if (!p) return '';
    if (p.startsWith('asset:')) return S().assets[p.slice(6)]?.data || '';
    return /^(https?:|data:|\/)/.test(p) ? p : `${BASE}img/${p}`;
}
function setSrc(el, p) {
    if (!el) return;
    const url = resolveImg(p);
    if (url) el.src = url; else el.removeAttribute('src');
}

function track(onMove, onEnd) {
    const up = (ev) => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        onEnd && onEnd(ev);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
}

const layerEl = (id) => document.querySelector(`#deskpet .dp-layer[data-id="${id}"]`);
const selLayer = () => S().config.layers.find((l) => l.id === st.sel) || null;
const faceLayer = () => S().config.layers.find((l) => l.isFace) || null;
const boxEl = () => document.querySelector('#deskpet .dp-box');

function editMode() {
    if (!st.editorOpen) return null;
    if (st.tab === 'layers') return 'layers';
    if (st.tab === 'interact') return 'zones';
    return null;
}

/* ------------------------------ 圖層 DOM ------------------------------ */
function applyLayer(l) {
    const el = layerEl(l.id);
    if (!el) return;
    const idx = S().config.layers.indexOf(l);
    el.style.left = `${l.x}%`;
    el.style.top = `${l.y}%`;
    el.style.width = `${l.w}%`;
    el.style.zIndex = idx + 1;
    if (l.sway) {
        el.classList.add('sway');
        el.style.transformOrigin = `${l.sway.px}% ${l.sway.py}%`;
        el.style.setProperty('--amp', `${l.sway.amp}deg`);
        el.style.setProperty('--dur', `${l.sway.dur}s`);
        el.style.setProperty('--delay', `${l.sway.delay}s`);
    } else {
        el.classList.remove('sway');
        el.style.transformOrigin = '';
    }
}

function makeLayerEl(l) {
    const img = document.createElement('img');
    img.className = 'dp-layer';
    img.draggable = false;
    img.dataset.id = l.id;
    img.addEventListener('load', updateSelection);
    setSrc(img, l.img);
    boxEl().appendChild(img);
    applyLayer(l);
    return img;
}

function applyZone(el, z) {
    el.style.left = `${z.x}%`;
    el.style.top = `${z.y}%`;
    el.style.width = `${z.w}%`;
    el.style.height = `${z.h}%`;
}

function updateSelection() {
    document.querySelectorAll('#deskpet .dp-layer').forEach((e) => e.classList.remove('dp-selected'));
    const pv = $('#deskpet .dp-pivot').hide();
    if (editMode() !== 'layers') return;
    const l = selLayer();
    const el = l && layerEl(l.id);
    if (!el) return;
    el.classList.add('dp-selected');
    if (l.sway) {
        pv.css({
            left: el.offsetLeft + el.offsetWidth * (l.sway.px / 100),
            top: el.offsetTop + el.offsetHeight * (l.sway.py / 100),
        }).show();
    }
}

function applyEditState() {
    const root = $('#deskpet');
    const m = editMode();
    root.toggleClass('dp-edit-layers', m === 'layers').toggleClass('dp-edit-zones', m === 'zones').toggleClass('dp-editing', !!m);
    updateSelection();
    refreshFace();
}

function refreshFace() {
    const l = faceLayer();
    const el = l && layerEl(l.id);
    if (!el) return;
    const c = S().config;
    let img = l.img;
    if (!editMode()) {
        if (st.pressed && c.expressions.press) img = c.expressions.press;
        else if (st.hoverHead && c.expressions.pat) img = c.expressions.pat;
    }
    setSrc(el, img);
}

/* ------------------------------ 建立桌寵 ------------------------------ */
function build() {
    $('#deskpet').remove();
    clearTimeout(st.idleTimer);
    const s = S();
    if (!s.enabled) return;
    const c = s.config;

    const root = $(`<div id="deskpet">
        <div class="dp-bubble"></div>
        <div class="dp-tools"><span class="dp-handle" title="拖曳移動">✥</span><span class="dp-edit" title="開啟編輯器">✎</span></div>
        <div class="dp-box"></div>
    </div>`);
    $('body').append(root);
    const box = boxEl();

    c.layers.forEach(makeLayerEl);

    for (const key of ['head', 'body']) {
        const z = c.zones[key];
        const el = document.createElement('div');
        el.className = 'dp-zone';
        el.dataset.zone = key;
        el.innerHTML = `<span class="dp-zlabel">${key === 'head' ? '頭（摸頭）' : '身體'}</span><i class="dp-rs"></i>`;
        applyZone(el, z);
        box.appendChild(el);
        if (key === 'head') {
            el.addEventListener('pointerenter', () => {
                if (editMode()) return;
                st.hoverHead = true;
                root.addClass('dp-happy');
                refreshFace();
                const now = Date.now();
                if (now - st.patCooldown > 2500) {
                    st.patCooldown = now;
                    say(pick(c.lines.pat), S().sendInteract);
                }
                resetIdle();
            });
            el.addEventListener('pointerleave', () => {
                st.hoverHead = false;
                root.removeClass('dp-happy');
                refreshFace();
            });
        }
    }

    const pv = document.createElement('div');
    pv.className = 'dp-pivot';
    box.appendChild(pv);

    box.addEventListener('pointerdown', (e) => {
        const mode = editMode();
        const t = e.target;
        if (mode === 'layers') return t.classList.contains('dp-pivot') ? pivotDrag(e) : layerDrag(e);
        const zone = t.closest && t.closest('.dp-zone');
        if (mode === 'zones') return zone && zoneDrag(e, zone);
        if (zone) {
            st.pressed = true;
            refreshFace();
            say(pick(S().config.lines.press), S().sendInteract);
            resetIdle();
        }
    });
    box.addEventListener('wheel', (e) => {
        if (editMode() !== 'layers') return;
        const l = selLayer();
        if (!l) return;
        e.preventDefault();
        l.w = clamp(round1(l.w * (e.deltaY < 0 ? 1.04 : 0.96)), 1, 200);
        applyLayer(l); updateSelection(); syncLayerFields(); save();
    }, { passive: false });

    root.find('.dp-handle')[0].addEventListener('pointerdown', (e) => {
        e.preventDefault();
        const r = root[0].getBoundingClientRect();
        const ox = r.left, oy = r.top, sx = e.clientX, sy = e.clientY;
        track((ev) => {
            const p = clampPos(ox + ev.clientX - sx, oy + ev.clientY - sy, r.width);
            const ss = S(); ss.freeX = p.x; ss.freeY = p.y; place();
        }, save);
    });
    root.find('.dp-edit')[0].addEventListener('click', openEditor);

    place();
    refreshFace();
    resetIdle();
    applyEditState();
}

/* ------------------------------ 編輯模式下的拖曳 ------------------------------ */
function layerDrag(e) {
    const l = selLayer();
    if (!l) return;
    e.preventDefault();
    const rect = boxEl().getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY, ox = l.x, oy = l.y;
    track((ev) => {
        l.x = round1(ox + ((ev.clientX - sx) / rect.width) * 100);
        l.y = round1(oy + ((ev.clientY - sy) / rect.height) * 100);
        applyLayer(l); updateSelection(); syncLayerFields();
    }, save);
}

function pivotDrag(e) {
    const l = selLayer();
    const el = l && layerEl(l.id);
    if (!l || !l.sway || !el) return;
    e.preventDefault();
    const br = boxEl().getBoundingClientRect();
    track((ev) => {
        l.sway.px = clamp(Math.round(((ev.clientX - br.left - el.offsetLeft) / el.offsetWidth) * 100), -50, 150);
        l.sway.py = clamp(Math.round(((ev.clientY - br.top - el.offsetTop) / el.offsetHeight) * 100), -50, 150);
        applyLayer(l); updateSelection(); syncLayerFields();
    }, save);
}

function zoneDrag(e, el) {
    e.preventDefault();
    const z = S().config.zones[el.dataset.zone];
    const resize = e.target.classList.contains('dp-rs');
    const rect = boxEl().getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY, o = { ...z };
    track((ev) => {
        const dx = ((ev.clientX - sx) / rect.width) * 100;
        const dy = ((ev.clientY - sy) / rect.height) * 100;
        if (resize) {
            z.w = round1(clamp(o.w + dx, 5, 100 - z.x));
            z.h = round1(clamp(o.h + dy, 5, 100 - z.y));
        } else {
            z.x = round1(clamp(o.x + dx, 0, 100 - z.w));
            z.y = round1(clamp(o.y + dy, 0, 100 - z.h));
        }
        applyZone(el, z);
    }, save);
}

/* ------------------------------ 對話 / 待機 ------------------------------ */
function say(text, sendToChat = false) {
    if (!text) return;
    const bubble = $('#deskpet .dp-bubble');
    bubble.text(text).addClass('show');
    clearTimeout(st.bubbleTimer);
    st.bubbleTimer = setTimeout(() => bubble.removeClass('show'), (S().config.bubbleTime || 3.5) * 1000);
    if (sendToChat) {
        const ta = $('#send_textarea');
        if (ta.val()?.toString().trim()) return;
        ta.val(text).trigger('input');
        $('#send_but').trigger('click');
    }
}

function resetIdle() {
    clearTimeout(st.idleTimer);
    const s = S();
    const [min, max] = s.config.idleInterval;
    const sec = min + Math.random() * Math.max(0, max - min);
    st.idleTimer = setTimeout(() => {
        if (!document.hidden && !st.editorOpen) say(pick(s.config.lines.idle), s.sendIdle);
        resetIdle();
    }, sec * 1000);
}

/* ------------------------------ 位置 ------------------------------ */
function clampPos(x, y, w) {
    return { x: clamp(x, 40 - w, window.innerWidth - 40), y: clamp(y, 0, window.innerHeight - 40) };
}

function place() {
    const root = $('#deskpet');
    if (!root.length) return;
    const s = S();
    const form = document.getElementById('send_form');
    const r = form ? form.getBoundingClientRect() : { left: 0, right: innerWidth, top: innerHeight, width: innerWidth };
    const w = s.size;
    const h = Math.round(s.size * (s.config.aspect || 1.2));
    root.css({ width: w, height: h }).toggleClass('dp-free', s.mode === 'free');
    if (s.mode === 'free') {
        let x = s.freeX, y = s.freeY;
        if (x == null || y == null) { x = r.left + s.sideOffset; y = r.top - h - 4; }
        const p = clampPos(x, y, w);
        root.css({ left: p.x, top: p.y, right: 'auto', bottom: 'auto' });
    } else {
        root.css({ top: 'auto', bottom: window.innerHeight - r.top + s.bottomOffset });
        if (s.align === 'left') root.css({ left: r.left + s.sideOffset, right: 'auto' });
        else if (s.align === 'right') root.css({ right: window.innerWidth - r.right + s.sideOffset, left: 'auto' });
        else root.css({ left: r.left + r.width / 2 - w / 2, right: 'auto' });
    }
    updateSelection();
}

/* ------------------------------ 圖片處理 ------------------------------ */
async function fileToData(file) {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 900 / Math.max(bmp.width, bmp.height));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(bmp.width * k));
    cv.height = Math.max(1, Math.round(bmp.height * k));
    cv.getContext('2d').drawImage(bmp, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/webp', 0.92);
}

async function addFiles(files) {
    const s = S();
    for (const f of files) {
        try {
            s.assets[uid()] = { name: f.name.replace(/\.[^.]+$/, ''), data: await fileToData(f) };
        } catch (e) {
            toastr.error(`「${f.name}」讀取失敗`);
        }
    }
    save();
    renderEditor();
}

function deleteAsset(id) {
    const s = S(), ref = `asset:${id}`;
    delete s.assets[id];
    s.config.layers.forEach((l) => { if (l.img === ref) { l.img = ''; setSrc(layerEl(l.id), ''); } });
    for (const k of ['pat', 'press']) if (s.config.expressions[k] === ref) s.config.expressions[k] = '';
    save();
    refreshFace();
    renderEditor();
}

/* ------------------------------ 編輯器面板 ------------------------------ */
const TABS = [['library', '圖片庫'], ['layers', '圖層'], ['interact', '互動'], ['lines', '台詞'], ['settings', '設定']];

const rng = (label, attr, val, min, max, step) =>
    `<label class="dp-row"><span>${label}</span><input type="range" ${attr} min="${min}" max="${max}" step="${step}" value="${val}"><output>${val}</output></label>`;

function assetOptions(selected, emptyLabel) {
    const a = S().assets;
    const opts = Object.entries(a).map(([id, v]) => `<option value="asset:${id}" ${selected === 'asset:' + id ? 'selected' : ''}>${esc(v.name)}</option>`);
    const extra = selected && !selected.startsWith('asset:') ? `<option value="${esc(selected)}" selected>${esc(selected)}</option>` : '';
    return `<option value="" ${!selected ? 'selected' : ''}>${emptyLabel}</option>${opts.join('')}${extra}`;
}

function tabLibrary() {
    const a = S().assets;
    const kb = Math.round(Object.values(a).reduce((n, v) => n + v.data.length * 0.75, 0) / 1024);
    const grid = Object.entries(a).map(([id, v]) =>
        `<div class="dp-asset"><img src="${v.data}"><span class="dp-aname" title="${esc(v.name)}">${esc(v.name)}</span><i class="dp-del" data-act="delAsset" data-id="${id}">×</i></div>`).join('');
    return `
    <div class="dp-hint">把表情、身體、耳朵、尾巴、飾品的圖片都傳到這裡（建議透明背景 PNG／WebP）。圖片會縮到最長邊 900px 再存進酒館設定。</div>
    <label class="menu_button" style="margin:0"><i class="fa-solid fa-upload"></i>&nbsp;上傳圖片（可多選）<input type="file" accept="image/*" multiple hidden></label>
    ${grid ? `<div class="dp-grid">${grid}</div>` : '<div class="dp-hint">目前還沒有圖片。</div>'}
    <div class="dp-hint">${Object.keys(a).length} 張，約 ${kb} KB。上傳完到「圖層」分頁把圖片放上桌寵。</div>`;
}

function tabLayers() {
    const c = S().config, l = selLayer();
    const hasAssets = Object.keys(S().assets).length > 0;
    const rows = [...c.layers].reverse().map((x) => {
        const src = resolveImg(x.img);
        return `<div class="dp-lrow ${x.id === st.sel ? 'sel' : ''}" data-act="select" data-id="${x.id}">
            ${src ? `<img src="${esc(src)}">` : '<img>'}
            <span class="dp-lname">${esc(x.name)}${x.isFace ? ' 🙂' : ''}${x.sway ? ' 〰' : ''}</span>
            <i class="fa-solid fa-arrow-up" data-act="up" title="往前一層"></i>
            <i class="fa-solid fa-arrow-down" data-act="down" title="往後一層"></i>
            <i class="fa-solid fa-trash" data-act="del" title="刪除"></i></div>`;
    }).join('');
    let detail = '';
    if (l) {
        detail = `<div class="dp-detail">
            <label class="dp-row"><span>名稱</span><input class="text_pole" data-lf="name" value="${esc(l.name)}"></label>
            <label class="dp-row"><span>圖片</span><select class="text_pole" data-lf="img">${assetOptions(l.img, '（未選）')}</select></label>
            ${rng('X 位置', 'data-lf="x"', l.x, -50, 150, 0.5)}
            ${rng('Y 位置', 'data-lf="y"', l.y, -50, 150, 0.5)}
            ${rng('寬度', 'data-lf="w"', l.w, 1, 200, 0.5)}
            <label class="checkbox_label"><input type="checkbox" data-lf="isFace" ${l.isFace ? 'checked' : ''}><span>這是「表情層」（摸頭／按下時換這層的圖）</span></label>
            <label class="checkbox_label"><input type="checkbox" data-lf="sway" ${l.sway ? 'checked' : ''}><span>讓這層擺動（耳朵／尾巴）</span></label>
            ${l.sway ? `
                ${rng('軸心 X%', 'data-sw="px"', l.sway.px, -50, 150, 1)}
                ${rng('軸心 Y%', 'data-sw="py"', l.sway.py, -50, 150, 1)}
                ${rng('擺動角度', 'data-sw="amp"', l.sway.amp, 0, 45, 0.5)}
                ${rng('週期(秒)', 'data-sw="dur"', l.sway.dur, 0.5, 8, 0.1)}
                ${rng('延遲(秒)', 'data-sw="delay"', l.sway.delay, 0, 5, 0.1)}
                <div class="dp-hint">軸心就是「固定不動的那一點」：耳朵放根部、尾巴放接身體處。也可以直接拖桌寵上的藍點。週期越小擺越快。</div>` : ''}
        </div>`;
    }
    return `
    ${!hasAssets ? '<div class="dp-warn">還沒有圖片，先到「圖片庫」上傳。</div>' : ''}
    <div class="dp-btns"><div class="menu_button" data-act="addLayer"><i class="fa-solid fa-plus"></i>&nbsp;新增圖層</div></div>
    ${rows ? `<div>${rows}</div>` : '<div class="dp-hint">目前沒有圖層。按「新增圖層」開始。</div>'}
    ${l ? '<div class="dp-hint">桌寵上：拖曳＝移動選中的圖層，滾輪＝縮放。清單越上面越靠前。</div>' : ''}
    ${detail}`;
}

function tabInteract() {
    const c = S().config, f = faceLayer();
    const row = (label, key, val) => `<label class="dp-row"><span>${label}</span>
        <select class="text_pole" data-expr="${key}">${assetOptions(val, key === 'idle' ? '（未選）' : '（不換圖）')}</select>
        <div class="menu_button" style="margin:0" data-act="prev" data-k="${key}">預覽</div></label>`;
    return `
    ${!f ? '<div class="dp-warn">還沒有「表情層」：到「圖層」分頁，選一個圖層並勾選「這是表情層」。</div>' : ''}
    ${row('待機', 'idle', f ? f.img : '')}
    ${row('摸頭', 'pat', c.expressions.pat)}
    ${row('按下', 'press', c.expressions.press)}
    <div class="dp-hint">待機＝平常的臉；摸頭＝滑鼠移到頭部感應區；按下＝按住感應區（放開就恢復）。</div>
    <div class="dp-sub">感應區</div>
    <div class="dp-hint">桌寵上綠框＝頭、橘框＝身體：拖曳移動，右下角小方塊調整大小。</div>
    <div class="dp-btns"><div class="menu_button" data-act="resetZones">重設感應區</div></div>`;
}

function tabLines() {
    const c = S().config;
    const ta = (label, key) => `<div class="dp-sub">${label}</div>
        <textarea class="text_pole" data-line="${key}">${esc(c.lines[key].join('\n'))}</textarea>
        <div class="dp-btns"><div class="menu_button" data-act="test" data-k="${key}">測試一句</div></div>`;
    return `
    <div class="dp-hint">一行一句，會隨機挑一句顯示。</div>
    ${ta('摸頭時', 'pat')}${ta('按下時', 'press')}${ta('待機時（隔一段時間自己說）', 'idle')}
    <div class="dp-sub">時間</div>
    <label class="dp-row"><span>待機最短(秒)</span><input type="number" class="text_pole" data-c="idleMin" min="5" value="${c.idleInterval[0]}"></label>
    <label class="dp-row"><span>待機最長(秒)</span><input type="number" class="text_pole" data-c="idleMax" min="5" value="${c.idleInterval[1]}"></label>
    ${rng('泡泡秒數', 'data-c="bubbleTime"', c.bubbleTime, 1, 10, 0.5)}`;
}

function tabSettings() {
    const s = S();
    return `
    <label class="dp-row"><span>位置</span>
        <select class="text_pole" data-s="mode">
            <option value="fixed" ${s.mode === 'fixed' ? 'selected' : ''}>固定在輸入框上方</option>
            <option value="free" ${s.mode === 'free' ? 'selected' : ''}>自由拖曳</option>
        </select></label>
    ${s.mode === 'free' ? `
        <div class="dp-hint">桌寵左上角會有 ✥，按住拖動即可。</div>
        <div class="dp-btns"><div class="menu_button" data-act="resetPos">回到輸入框上方</div></div>` : `
        <label class="dp-row"><span>對齊</span><select class="text_pole" data-s="align">
            <option value="left" ${s.align === 'left' ? 'selected' : ''}>靠左</option>
            <option value="center" ${s.align === 'center' ? 'selected' : ''}>置中</option>
            <option value="right" ${s.align === 'right' ? 'selected' : ''}>靠右</option></select></label>
        <label class="dp-row"><span>水平邊距</span><input type="number" class="text_pole" data-s="sideOffset" value="${s.sideOffset}"></label>
        <label class="dp-row"><span>離輸入框</span><input type="number" class="text_pole" data-s="bottomOffset" value="${s.bottomOffset}"></label>`}
    ${rng('桌寵大小', 'data-s="size"', s.size, 80, 600, 10)}
    ${rng('畫布高寬比', 'data-c="aspect"', s.config.aspect, 0.5, 2.5, 0.05)}
    <div class="dp-hint">畫布就是編輯時看到的藍色虛線框；高寬比決定它有多高。</div>
    <label class="checkbox_label"><input type="checkbox" data-s="sendIdle" ${s.sendIdle ? 'checked' : ''}><span>待機台詞實際送進聊天</span></label>
    <label class="checkbox_label"><input type="checkbox" data-s="sendInteract" ${s.sendInteract ? 'checked' : ''}><span>摸頭／按下台詞實際送進聊天</span></label>
    <div class="dp-btns"><div class="menu_button" data-act="resetAll">還原全部（含圖片庫）</div></div>`;
}

const TAB_HTML = { library: tabLibrary, layers: tabLayers, interact: tabInteract, lines: tabLines, settings: tabSettings };

function renderEditor() {
    const ed = $('#dp_editor');
    if (!ed.length) return;
    ed.find('.dp-tab').each(function () { $(this).toggleClass('active', this.dataset.tab === st.tab); });
    ed.find('.dp-ed-body').html(TAB_HTML[st.tab]());
    applyEditState();
}

function syncLayerFields() {
    const l = selLayer();
    if (!l) return;
    $('#dp_editor [data-lf]').each(function () {
        const k = this.dataset.lf;
        if (['x', 'y', 'w'].includes(k)) { this.value = l[k]; $(this).next('output').text(l[k]); }
    });
    if (l.sway) {
        $('#dp_editor [data-sw]').each(function () {
            const v = l.sway[this.dataset.sw];
            this.value = v; $(this).next('output').text(v);
        });
    }
}

const fire = (e, el) => (el.type === 'range' ? e.type === 'input' : e.type === 'change');

function openEditor() {
    const s = S();
    if (!s.enabled) { s.enabled = true; $('#dp_enabled').prop('checked', true); build(); save(); }
    st.editorOpen = true;
    if (!selLayer()) st.sel = s.config.layers.length ? s.config.layers[s.config.layers.length - 1].id : null;
    if ($('#dp_editor').length) { $('#dp_editor').show(); renderEditor(); return; }
    st.tab = Object.keys(s.assets).length ? 'layers' : 'library';

    const ed = $(`<div id="dp_editor">
        <div class="dp-ed-head"><span>🐾 桌寵編輯器</span><span class="dp-close" data-act="close">✕</span></div>
        <div class="dp-tabs">${TABS.map(([k, n]) => `<div class="dp-tab" data-tab="${k}">${n}</div>`).join('')}</div>
        <div class="dp-ed-body"></div></div>`);
    $('body').append(ed);

    // 面板拖曳
    ed.find('.dp-ed-head')[0].addEventListener('pointerdown', (e) => {
        if (e.target.dataset.act) return;
        e.preventDefault();
        const r = ed[0].getBoundingClientRect();
        const ox = r.left, oy = r.top, sx = e.clientX, sy = e.clientY;
        track((ev) => ed.css({ left: clamp(ox + ev.clientX - sx, 0, innerWidth - 60), top: clamp(oy + ev.clientY - sy, 0, innerHeight - 40), right: 'auto' }));
    });

    ed.on('click', '[data-tab]', function () { st.tab = this.dataset.tab; renderEditor(); });
    ed.on('input', 'input[type=range]', function () { $(this).next('output').text(this.value); });
    ed.on('change', 'input[type=file]', function () { addFiles([...this.files]); this.value = ''; });

    ed.on('click', '[data-act]', function (e) {
        const act = this.dataset.act, c = S().config;
        const rowId = $(this).closest('[data-id]').data('id') || this.dataset.id;
        if (act === 'close') { st.editorOpen = false; ed.hide(); applyEditState(); return; }
        if (act === 'delAsset') { if (confirm('刪除這張圖片？用到它的圖層會變成空白。')) deleteAsset(this.dataset.id); return; }
        if (act === 'select') { st.sel = rowId; renderEditor(); return; }
        if (act === 'addLayer') {
            const first = Object.keys(S().assets)[0];
            const l = { id: 'L' + uid(), name: `圖層 ${c.layers.length + 1}`, img: first ? `asset:${first}` : '', x: 10, y: 10, w: 50, isFace: false, sway: null };
            c.layers.push(l); makeLayerEl(l); st.sel = l.id; save(); renderEditor(); return;
        }
        if (act === 'up' || act === 'down') {
            e.stopPropagation();
            const a = c.layers, i = a.findIndex((x) => x.id === rowId), j = i + (act === 'up' ? 1 : -1);
            if (i < 0 || j < 0 || j >= a.length) return;
            [a[i], a[j]] = [a[j], a[i]];
            a.forEach(applyLayer); save(); renderEditor(); return;
        }
        if (act === 'del') {
            e.stopPropagation();
            if (!confirm('刪除這個圖層？')) return;
            c.layers = c.layers.filter((x) => x.id !== rowId);
            layerEl(rowId)?.remove();
            if (st.sel === rowId) st.sel = c.layers.length ? c.layers[c.layers.length - 1].id : null;
            c.layers.forEach(applyLayer); save(); renderEditor(); return;
        }
        if (act === 'prev') {
            const f = faceLayer(), k = this.dataset.k;
            if (!f) return toastr.warning('還沒有表情層');
            setSrc(layerEl(f.id), k === 'idle' ? f.img : (c.expressions[k] || f.img));
            return;
        }
        if (act === 'resetZones') {
            c.zones = structuredClone(DEFAULT_CONFIG.zones);
            document.querySelectorAll('#deskpet .dp-zone').forEach((el) => applyZone(el, c.zones[el.dataset.zone]));
            save(); return;
        }
        if (act === 'test') { say(pick(c.lines[this.dataset.k]), false); return; }
        if (act === 'resetPos') { const s2 = S(); s2.freeX = s2.freeY = null; save(); place(); return; }
        if (act === 'resetAll') {
            if (!confirm('確定要還原全部設定並刪除圖片庫嗎？')) return;
            extension_settings[NAME] = structuredClone(DEFAULT_SETTINGS);
            st.sel = null; save(); build(); renderEditor();
        }
    });

    // 圖層欄位
    ed.on('input change', '[data-lf]', function (e) {
        if (!fire(e, this)) return;
        const l = selLayer(); if (!l) return;
        const k = this.dataset.lf;
        if (k === 'isFace') {
            S().config.layers.forEach((x) => { x.isFace = false; setSrc(layerEl(x.id), x.img); });
            l.isFace = this.checked; refreshFace(); save(); renderEditor();
        } else if (k === 'name') { l.name = this.value; save(); renderEditor(); }
        else if (k === 'img') { l.img = this.value; setSrc(layerEl(l.id), l.img); refreshFace(); save(); renderEditor(); }
        else if (k === 'sway') {
            l.sway = this.checked ? { px: 50, py: 100, amp: 6, dur: 3, delay: 0 } : null;
            applyLayer(l); save(); renderEditor();
        } else { l[k] = +this.value; applyLayer(l); updateSelection(); save(); }
    });
    ed.on('input', '[data-sw]', function () {
        const l = selLayer(); if (!l || !l.sway) return;
        l.sway[this.dataset.sw] = +this.value;
        applyLayer(l); updateSelection(); save();
    });

    // 表情
    ed.on('change', '[data-expr]', function () {
        const k = this.dataset.expr, c = S().config;
        if (k === 'idle') { const f = faceLayer(); if (!f) return toastr.warning('先指定表情層'); f.img = this.value; }
        else c.expressions[k] = this.value;
        refreshFace(); save();
    });

    // 台詞 / 時間
    ed.on('input', '[data-line]', function () {
        S().config.lines[this.dataset.line] = this.value.split('\n').map((x) => x.trim()).filter(Boolean);
        save();
    });
    ed.on('input change', '[data-c]', function (e) {
        if (!fire(e, this)) return;
        const c = S().config, k = this.dataset.c, v = +this.value;
        if (k === 'idleMin') c.idleInterval[0] = Math.max(5, v);
        else if (k === 'idleMax') c.idleInterval[1] = Math.max(c.idleInterval[0], v);
        else if (k === 'bubbleTime') c.bubbleTime = v;
        else if (k === 'aspect') { c.aspect = v; place(); }
        save(); if (k.startsWith('idle')) resetIdle();
    });

    // 外觀設定
    ed.on('input change', '[data-s]', function (e) {
        if (!fire(e, this)) return;
        const s2 = S(), k = this.dataset.s;
        s2[k] = this.type === 'checkbox' ? this.checked : (this.type === 'range' || this.type === 'number') ? +this.value : this.value;
        save(); place();
        if (k === 'mode') renderEditor();
    });

    renderEditor();
}

/* ------------------------------ 擴充面板（小） ------------------------------ */
function buildSettingsUI() {
    $('#extensions_settings2').append(`
    <div id="deskpet_settings" class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>Desk Pet 桌寵</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <label class="checkbox_label"><input type="checkbox" id="dp_enabled"><span>啟用桌寵</span></label>
        <div id="dp_open" class="menu_button"><i class="fa-solid fa-pen"></i>&nbsp;開啟桌寵編輯器</div>
      </div>
    </div>`);
    $('#dp_enabled').prop('checked', S().enabled).on('change', function () {
        S().enabled = this.checked; save(); build();
    });
    $('#dp_open').on('click', openEditor);
}

jQuery(() => {
    S();
    buildSettingsUI();
    build();
    window.addEventListener('resize', place);
    document.addEventListener('pointerup', () => {
        if (!st.pressed) return;
        st.pressed = false;
        refreshFace();
    });
    const form = document.getElementById('send_form');
    if (form && window.ResizeObserver) new ResizeObserver(place).observe(form);
});
