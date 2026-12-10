import { extension_settings } from '../../../extensions.js';
import { saveSettingsDebounced } from '../../../../script.js';

const NAME = 'deskpet';
// 圖片預設放在本擴充資料夾的 img/ 底下
const BASE = new URL('.', import.meta.url).href;

/* ------------------------------------------------------------------
 * 預設設定（圖片檔名請換成你自己的）
 * 座標單位：x / y / w 都是「佔整個桌寵框的百分比」
 *   x,y = 圖片左上角位置；w = 圖片寬度
 *   sway = 擺動骨架：px,py = 軸心(圖片自身的百分比)；amp = 擺動角度；dur = 週期(秒)；delay = 延遲(秒)
 *   z = 圖層順序（越大越上面）
 * ------------------------------------------------------------------ */
const DEFAULT_CONFIG = {
    aspect: 1.2, // 桌寵框 高/寬 比例
    faceLayer: 'face', // 會被表情切換的圖層 id
    layers: [
        { id: 'tail', img: 'tail.png', x: 60, y: 55, w: 35, z: 1,
          sway: { px: 10, py: 90, amp: 12, dur: 2.4, delay: 0 } },
        { id: 'body', img: 'body.png', x: 10, y: 10, w: 80, z: 2 },
        { id: 'face', img: 'face_normal.png', x: 10, y: 10, w: 80, z: 3 },
        { id: 'ear_l', img: 'ear_l.png', x: 18, y: 2, w: 25, z: 4,
          sway: { px: 50, py: 100, amp: 4, dur: 3.1, delay: 0 } },
        { id: 'ear_r', img: 'ear_r.png', x: 57, y: 2, w: 25, z: 4,
          sway: { px: 50, py: 100, amp: 4, dur: 3.3, delay: 0.4 } },
        { id: 'ribbon', img: 'ribbon.png', x: 40, y: 45, w: 20, z: 5 },
    ],
    // 表情圖（檔名放 img/ 底下，會替換 faceLayer 那一層）
    expressions: {
        idle: 'face_normal.png',
        pat: 'face_happy.png',
        press: 'face_shock.png',
    },
    // 感應區（百分比）
    zones: {
        head: { x: 15, y: 0, w: 70, h: 40 },
        body: { x: 15, y: 40, w: 70, h: 55 },
    },
    // 台詞（會從陣列中隨機挑一句）
    lines: {
        pat: ['嘿嘿～', '再摸一下嘛', '呼嚕嚕…'],
        press: ['呀！不要戳啦！', '痛痛痛！', '……幹嘛啦'],
        idle: ['在發呆中…', '你還在嗎？', '喵～', '今天也要加油喔'],
    },
    idleInterval: [60, 180], // 待機台詞間隔（秒，隨機範圍）
    bubbleTime: 3.5, // 對話泡泡顯示秒數
};

const DEFAULT_SETTINGS = {
    enabled: true,
    size: 260, // 桌寵寬度(px)
    align: 'left', // left | center | right
    sideOffset: 10, // 與輸入框邊緣的水平距離(px)
    bottomOffset: 0, // 與輸入框上緣的距離(px)
    sendIdle: false, // 待機台詞是否真的送進聊天
    sendInteract: false, // 摸頭/按下的台詞是否真的送進聊天
    config: DEFAULT_CONFIG,
};

const state = { hoverHead: false, pressed: false, idleTimer: null, bubbleTimer: null, patCooldown: 0 };

function S() {
    if (!extension_settings[NAME]) {
        extension_settings[NAME] = structuredClone(DEFAULT_SETTINGS);
    }
    // 補齊新欄位
    for (const k of Object.keys(DEFAULT_SETTINGS)) {
        if (extension_settings[NAME][k] === undefined) {
            extension_settings[NAME][k] = structuredClone(DEFAULT_SETTINGS[k]);
        }
    }
    return extension_settings[NAME];
}

function resolveImg(p) {
    if (!p) return '';
    return /^(https?:|data:|\/)/.test(p) ? p : `${BASE}img/${p}`;
}

const pick = (arr) => (arr && arr.length ? arr[Math.floor(Math.random() * arr.length)] : '');

/* ------------------------------ 建立桌寵 ------------------------------ */
function build() {
    $('#deskpet').remove();
    clearTimeout(state.idleTimer);
    const s = S();
    if (!s.enabled) return;
    const c = s.config;

    const root = $('<div id="deskpet"><div class="dp-bubble"></div><div class="dp-box"></div></div>');
    const box = root.find('.dp-box');

    for (const l of c.layers) {
        const img = document.createElement('img');
        img.className = 'dp-layer';
        img.draggable = false;
        img.dataset.id = l.id;
        img.src = resolveImg(l.img);
        img.style.left = `${l.x}%`;
        img.style.top = `${l.y}%`;
        img.style.width = `${l.w}%`;
        img.style.zIndex = l.z ?? 1;
        if (l.sway) {
            img.classList.add('sway');
            img.style.transformOrigin = `${l.sway.px ?? 50}% ${l.sway.py ?? 100}%`;
            img.style.setProperty('--amp', `${l.sway.amp ?? 5}deg`);
            img.style.setProperty('--dur', `${l.sway.dur ?? 3}s`);
            img.style.setProperty('--delay', `${l.sway.delay ?? 0}s`);
        }
        box.append(img);
    }

    for (const key of ['head', 'body']) {
        const z = c.zones?.[key];
        if (!z) continue;
        const el = $(`<div class="dp-zone" data-zone="${key}"></div>`).css({
            left: `${z.x}%`, top: `${z.y}%`, width: `${z.w}%`, height: `${z.h}%`,
        });
        box.append(el);
    }

    $('body').append(root);

    // 互動
    root.on('pointerenter', '[data-zone="head"]', () => {
        state.hoverHead = true;
        refreshFace();
        root.addClass('dp-happy');
        const now = Date.now();
        if (now - state.patCooldown > 2500) {
            state.patCooldown = now;
            say(pick(c.lines?.pat), s.sendInteract);
        }
        resetIdle();
    });
    root.on('pointerleave', '[data-zone="head"]', () => {
        state.hoverHead = false;
        root.removeClass('dp-happy');
        refreshFace();
    });
    root.on('pointerdown', '.dp-zone', () => {
        state.pressed = true;
        refreshFace();
        say(pick(c.lines?.press), s.sendInteract);
        resetIdle();
    });
    $(document).off('pointerup.deskpet').on('pointerup.deskpet', () => {
        if (!state.pressed) return;
        state.pressed = false;
        refreshFace();
    });

    place();
    refreshFace();
    resetIdle();
}

function refreshFace() {
    const c = S().config;
    const face = document.querySelector(`#deskpet .dp-layer[data-id="${c.faceLayer}"]`);
    if (!face) return;
    const key = state.pressed ? 'press' : state.hoverHead ? 'pat' : 'idle';
    const file = c.expressions?.[key] || c.expressions?.idle;
    if (file) face.src = resolveImg(file);
}

/* ------------------------------ 對話 ------------------------------ */
function say(text, sendToChat = false) {
    if (!text) return;
    const bubble = $('#deskpet .dp-bubble');
    bubble.text(text).addClass('show');
    clearTimeout(state.bubbleTimer);
    state.bubbleTimer = setTimeout(() => bubble.removeClass('show'), (S().config.bubbleTime || 3.5) * 1000);

    if (sendToChat) {
        const ta = $('#send_textarea');
        if (ta.val()?.toString().trim()) return; // 使用者正在打字就不覆蓋
        ta.val(text).trigger('input');
        $('#send_but').trigger('click');
    }
}

function resetIdle() {
    clearTimeout(state.idleTimer);
    const s = S();
    const [min, max] = s.config.idleInterval || [60, 180];
    const sec = min + Math.random() * Math.max(0, max - min);
    state.idleTimer = setTimeout(() => {
        if (!document.hidden) say(pick(s.config.lines?.idle), s.sendIdle);
        resetIdle();
    }, sec * 1000);
}

/* ------------------------------ 位置（固定在輸入框上方） ------------------------------ */
function place() {
    const root = $('#deskpet');
    const form = document.getElementById('send_form');
    if (!root.length || !form) return;
    const s = S();
    const r = form.getBoundingClientRect();
    const w = s.size;
    const h = s.size * (s.config.aspect || 1.2);
    root.css({ width: w, height: h, bottom: window.innerHeight - r.top + s.bottomOffset, left: 'auto', right: 'auto' });
    if (s.align === 'left') root.css('left', r.left + s.sideOffset);
    else if (s.align === 'right') root.css('right', window.innerWidth - r.right + s.sideOffset);
    else root.css('left', r.left + r.width / 2 - w / 2);
}

/* ------------------------------ 設定面板 ------------------------------ */
function buildSettingsUI() {
    const s = S();
    const html = `
    <div id="deskpet_settings" class="inline-drawer">
      <div class="inline-drawer-toggle inline-drawer-header">
        <b>Desk Pet 桌寵</b>
        <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
      </div>
      <div class="inline-drawer-content">
        <label class="checkbox_label"><input type="checkbox" id="dp_enabled"><span>啟用桌寵</span></label>
        <label>大小（寬度 px）：<span id="dp_size_v"></span>
          <input type="range" id="dp_size" min="80" max="600" step="10"></label>
        <label>對齊：
          <select id="dp_align" class="text_pole">
            <option value="left">靠左</option><option value="center">置中</option><option value="right">靠右</option>
          </select></label>
        <label>水平邊距 px：<input type="number" id="dp_side" class="text_pole"></label>
        <label>與輸入框距離 px：<input type="number" id="dp_bottom" class="text_pole"></label>
        <label class="checkbox_label"><input type="checkbox" id="dp_sendIdle"><span>待機台詞實際送進聊天</span></label>
        <label class="checkbox_label"><input type="checkbox" id="dp_sendInteract"><span>摸頭/按下台詞實際送進聊天</span></label>
        <hr>
        <b>角色設定 JSON（圖層、表情、感應區、台詞）</b>
        <textarea id="dp_config" class="text_pole"></textarea>
        <div class="menu_button_container" style="display:flex;gap:6px;margin-top:6px">
          <div id="dp_apply" class="menu_button">套用 JSON</div>
          <div id="dp_reset" class="menu_button">還原預設</div>
        </div>
      </div>
    </div>`;
    $('#extensions_settings2').append(html);

    const sync = () => {
        $('#dp_enabled').prop('checked', s.enabled);
        $('#dp_size').val(s.size); $('#dp_size_v').text(s.size);
        $('#dp_align').val(s.align);
        $('#dp_side').val(s.sideOffset);
        $('#dp_bottom').val(s.bottomOffset);
        $('#dp_sendIdle').prop('checked', s.sendIdle);
        $('#dp_sendInteract').prop('checked', s.sendInteract);
        $('#dp_config').val(JSON.stringify(s.config, null, 2));
    };
    sync();

    const save = () => saveSettingsDebounced();
    $('#dp_enabled').on('change', function () { s.enabled = this.checked; save(); build(); });
    $('#dp_size').on('input', function () { s.size = +this.value; $('#dp_size_v').text(s.size); save(); place(); });
    $('#dp_align').on('change', function () { s.align = this.value; save(); place(); });
    $('#dp_side').on('input', function () { s.sideOffset = +this.value || 0; save(); place(); });
    $('#dp_bottom').on('input', function () { s.bottomOffset = +this.value || 0; save(); place(); });
    $('#dp_sendIdle').on('change', function () { s.sendIdle = this.checked; save(); });
    $('#dp_sendInteract').on('change', function () { s.sendInteract = this.checked; save(); });
    $('#dp_apply').on('click', () => {
        try {
            s.config = JSON.parse($('#dp_config').val());
            save(); build();
            toastr.success('已套用');
        } catch (e) {
            toastr.error('JSON 格式錯誤：' + e.message);
        }
    });
    $('#dp_reset').on('click', () => {
        s.config = structuredClone(DEFAULT_CONFIG);
        sync(); save(); build();
    });
}

jQuery(() => {
    S();
    buildSettingsUI();
    build();
    window.addEventListener('resize', place);
    const form = document.getElementById('send_form');
    if (form && window.ResizeObserver) new ResizeObserver(place).observe(form);
});
