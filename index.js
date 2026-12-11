import { extension_settings, getContext } from '../../../extensions.js';
import { generateQuietPrompt, saveSettingsDebounced } from '../../../../script.js';

const MODULE_NAME = 'novel_extract';
const ext = (extension_settings[MODULE_NAME] ??= {
    chunkSize: 5000,
    maxChunks: 40,
    bookName: '小说解析',
    systemRef: '',
});

const state = {
    novel: '', chunks: [], chunkResults: [],
    archive: '', playbook: '', entries: [],
    running: false, aborted: false,
};

const $ = (s) => document.querySelector(s);

const TEMPLATE = `
<div id="neContainer" class="novel-extract-container">
  <div class="inline-drawer">
    <div class="inline-drawer-toggle inline-drawer-header">
      <b>小说解析引擎 (Novel → Card)</b>
      <div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div>
    </div>
    <div class="inline-drawer-content">
      <label>小说文件 (txt/md, 可多选)</label>
      <input id="ne_file" type="file" accept=".txt,.md" multiple />
      <label>或直接粘贴文本</label>
      <textarea id="ne_text" class="text_pole textarea_compact" rows="5" placeholder="把小说文本粘贴到这里"></textarea>
      <div class="ne-row">
        <span>片段长度<input id="ne_chunk" type="number" min="1500" max="12000" step="500" value="${ext.chunkSize}"></span>
        <span>最大片段数<input id="ne_max" type="number" min="5" max="200" value="${ext.maxChunks}"></span>
        <span>世界书名<input id="ne_book" type="text" value="${ext.bookName}"></span>
      </div>
      <label>体系参考(可选: 粘贴你的E0-E10定稿, 组装时对齐)</label>
      <textarea id="ne_sys" class="text_pole textarea_compact" rows="3">${ext.systemRef}</textarea>
      <div class="ne-buttons">
        <button id="ne_start" class="menu_button">① 开始解析</button>
        <button id="ne_abort" class="menu_button" disabled>中止</button>
        <button id="ne_play" class="menu_button" disabled>② 玩法图鉴</button>
        <button id="ne_build" class="menu_button" disabled>③ 组装出卡</button>
      </div>
      <div class="ne-buttons">
        <button id="ne_save" class="menu_button" disabled>写入世界书</button>
        <button id="ne_dl" class="menu_button" disabled>下载 JSON</button>
        <button id="ne_copy" class="menu_button" disabled>复制全部文本</button>
      </div>
      <div class="ne-progress"><div id="ne_bar" class="ne-progress-bar"></div></div>
      <div id="ne_status" class="ne-status">就绪</div>
    </div>
  </div>
</div>`;

function setStatus(msg) { $('#ne_status').textContent = msg; }
function setProgress(done, total) {
    $('#ne_bar').style.width = (total ? Math.round(done / total * 100) : 0) + '%';
}
function saveOpts() {
    ext.chunkSize = Math.max(1500, Number($('#ne_chunk').value) || 5000);
    ext.maxChunks = Math.max(5, Number($('#ne_max').value) || 40);
    ext.bookName = $('#ne_book').value.trim() || '小说解析';
    ext.systemRef = $('#ne_sys').value;
    saveSettingsDebounced();
}
async function llm(prompt) {
    return (await generateQuietPrompt(prompt, false, true) || '').trim();
}

function chunkText(text, size, overlap = 200) {
    const paras = text.replace(/\r/g, '').split(/\n\s*\n/);
    const chunks = []; let cur = '';
    for (const p of paras) {
        if ((cur + p).length > size && cur) {
            chunks.push(cur); cur = cur.slice(Math.max(0, cur.length - overlap)) + '\n' + p;
        } else cur += (cur ? '\n' : '') + p;
    }
    if (cur.trim()) chunks.push(cur);
    return chunks;
}

function buildChunkPrompt(chunk, i, total) {
    return `你是小说解析引擎。以下是一部小说的第${i}/${total}个片段。提取本片段信息, 输出增量档案:
# 事件 (每条一句, ≤8条)
# 角色 (仅本片段出现的: 姓名|外貌要点[发色/瞳色/脸型/体型/标志物]|性格|说话风格|台词摘录1句|与主角关系|性张力加注[敏感部位/小动作/主动被动/招牌行为])
# 设定 (世界观/地点/服饰道具, 服饰按日常|精致|暴露分类)
# 玩法 (招牌互动+动作链原文依据|权力关系|禁忌底线|反差表现)
要求: 只输出本片段新增信息; 每板块≤8条; 总长≤600字; 某板块无内容写"无"。

【片段开始】
${chunk}
【片段结束】`;
}

async function mergeArchive(parts) {
    let items = parts.filter(p => p && p.trim() !== '无');
    while (items.join('').length > 16000 && items.length > 1) {
        const groups = [];
        for (let i = 0; i < items.length; i += 4) groups.push(items.slice(i, i + 4));
        const next = [];
        for (const g of groups) {
            next.push(await llm(`以下是同一部小说的若干份解析增量档案, 合并去重压缩(保留全部角色/玩法/场景条目):\n\n${g.map((x, i) => `--- 段${i + 1} ---\n${x}`).join('\n\n')}`));
        }
        items = next;
    }
    return await llm(`以下增量档案来自同一部小说的分段解析。合并为完整《解析档案》, Markdown四板块:
# A 剧情板块: 一句话梗概; 主线脉络≤10条; 关键场景清单(场景名|地点|在场人物|事件|尺度分级SFW/暧昧/NSFW)
# B 角色板块(每个重要角色): 姓名/性别/年龄/职业; 外貌逐项(发色发型/瞳色/脸型/体型/肤质/标志特征); 性格(表面vs内里); 说话风格+台词摘录; 与主角关系; 性张力加注(敏感部位/小动作/主动被动/招牌行为)
# C 设定板块: 世界观/地点清单; 规则禁忌; 服装与物品志(按日常/精致/暴露分类)
# D 玩法板块: 核心互动模式(权力关系); 招牌玩法清单(逐条+频次); 快感结构(铺垫/节奏/高潮触发); 禁忌底线; 反差对照

${items.map((x, i) => `--- 档案${i + 1} ---\n${x}`).join('\n\n')}`);
}

function buildPlaybookPrompt(archive) {
    return `【玩法专项解析】基于以下《解析档案》的D板块与全文线索, 输出《玩法图鉴》, 每条:
玩法名 | 参与者 | 动作链(原文依据) | 对应NAI行为tag | 对应状态词 | 对应机位配方 | 快感等级1-5 | 频次
词库边界: 状态词= panties aside/skirt lift/shirt lift/bra lift/unbuttoned/open shirt/underboob/sideboob/cleavage/see-through/sheer fabric/crotchless pantyhose/spread legs/nipples/pussy; 行为= vaginal/missionary/doggystyle/cowgirl position/girl on top/all fours/straddling/cunnilingus/breast sucking/kissing/fingering/footjob/paizuri; 机位= upskirt+from below/foot focus/close-up/from above/portrait/cowboy shot。
结尾输出《新增组合池》: 10组"进行中+刚经历+诱惑展示+前戏"四类组合, 标注主动/被动, 相邻组不重复。

《解析档案》:
${archive}`;
}

function buildAssemblyPrompt(archive, playbook) {
    return `【组装世界书】基于《解析档案》与《玩法图鉴》(不要重读原文), 按以下体系输出条目。信息不足用推断并标[推断]。体系参考:
E1 参数卡: 主角外观核心tag/妆容体系/丝袜体系/标志物/性格表演/铁律 (tag需含: 脸型/肤质/体型/长发等固定段)
E2 造型池: 发色/瞳色/发型/表演人格, 每池≥6项
E3 服装池: 物品志→NAI tag, 按品类分组≥10件, 注明开扣方式
E4 SFW子类型: 5种子类型+各自光线机位
E5 NSFW配方: 行为词映射表/快感组合池≥5组/表情库/状态词库增补
E6 场景池: ≥8个场景tag
E5.5 镜头适配: 招牌玩法对应机位配方
E10 负面栏增量: 角色绝不接受的事物→禁词
输出格式: 条目间用=====分隔, 每条目首行为【条目名】, 内容为可粘贴文本。
${ext.systemRef ? '\n【用户体系参考(优先对齐其词库与格式)】\n' + ext.systemRef : ''}

《解析档案》:
${archive}

《玩法图鉴》:
${playbook}`;
}

function parseEntries(text) {
    const parts = text.split(/={3,}/).map(s => s.trim()).filter(Boolean);
    const entries = [];
    for (const part of parts) {
        const m = part.match(/【(.+?)】\s*([\s\S]*)/);
        if (m && m[2].trim()) entries.push({ title: m[1].trim(), content: m[2].trim() });
    }
    return entries.length ? entries : [{ title: '小说解析·组装结果', content: text }];
}

function makeEntry(uid, title, content) {
    return {
        uid, key: [title], keysecondary: [], comment: title, content,
        constant: true, selective: false, selectiveLogic: 0,
        order: 100 + uid, position: 1, disable: false,
        excludeRecursion: false, preventRecursion: false, delayUntilRecursion: false,
        probability: 100, useProbability: true, depth: 4,
        addMemo: true, group: '', groupOverride: false, groupWeight: 100,
        scanDepth: null, caseSensitive: null, matchWholeWords: null, useGroupScoring: null,
        automationId: '', role: 0, vectorized: false, sticky: null, cooldown: null, delay: null,
    };
}
function buildBook(entries) {
    const out = {};
    entries.forEach((e, i) => { out[String(i)] = makeEntry(i, e.title, e.content); });
    return { entries: out };
}
function downloadBook() {
    const blob = new Blob([JSON.stringify(buildBook(state.entries), null, 4)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${ext.bookName}.json`;
    a.click();
}
async function saveToWI() {
    let WI = null;
    try { WI = await import('../../../world-info.js'); } catch { /* 版本差异, 走兜底 */ }
    try {
        if (WI && typeof WI.createNewWorldInfo === 'function' && typeof WI.saveWorldInfo === 'function') {
            const book = (await WI.createNewWorldInfo(ext.bookName)) || {};
            book.entries = {};
            state.entries.forEach((e, i) => { book.entries[String(i)] = makeEntry(i, e.title, e.content); });
            await WI.saveWorldInfo(ext.bookName, book, true);
            return true;
        }
    } catch (e) { console.warn('[NovelExtract] 世界书直写失败, 请用JSON导入', e); }
    return false;
}
function fullText() {
    return `《解析档案》\n${state.archive}\n\n=====\n\n《玩法图鉴》\n${state.playbook}\n\n=====\n\n《世界书条目》\n${state.entries.map(e => `【${e.title}】\n${e.content}`).join('\n\n=====\n\n')}`;
}

async function onStart() {
    if (state.running) return;
    const pasted = $('#ne_text').value.trim();
    state.novel = pasted || state.novel;
    if (!state.novel) { setStatus('请先导入文件或粘贴文本'); return; }
    saveOpts();
    state.chunks = chunkText(state.novel, ext.chunkSize).slice(0, ext.maxChunks);
    state.chunkResults = []; state.running = true; state.aborted = false;
    $('#ne_start').disabled = true; $('#ne_abort').disabled = false;
    if (state.chunks.length >= ext.maxChunks && state.novel.length > ext.chunkSize * ext.maxChunks)
        setStatus(`警告: 文本超出最大片段数, 仅解析前${ext.maxChunks}块`);
    for (let i = 0; i < state.chunks.length; i++) {
        if (state.aborted) break;
        setStatus(`解析片段 ${i + 1}/${state.chunks.length}…`);
        try { state.chunkResults.push(await llm(buildChunkPrompt(state.chunks[i], i + 1, state.chunks.length))); }
        catch (e) { console.error(e); state.chunkResults.push('无'); setStatus(`片段${i + 1}失败: ${e.message}, 已跳过`); }
        setProgress(i + 1, state.chunks.length);
    }
    state.running = false;
    $('#ne_start').disabled = false; $('#ne_abort').disabled = true;
    $('#ne_play').disabled = false;
    setStatus(`片段解析完成(${state.chunkResults.length}块)。可执行②玩法图鉴或直接③组装。`);
}

async function ensureArchive() {
    if (state.archive) return state.archive;
    if (!state.chunkResults.length) throw new Error('请先执行①开始解析');
    setStatus('合并档案中…');
    state.archive = await mergeArchive(state.chunkResults);
    return state.archive;
}

async function onPlay() {
    try {
        const archive = await ensureArchive();
        setStatus('生成玩法图鉴中…');
        state.playbook = await llm(buildPlaybookPrompt(archive));
        $('#ne_build').disabled = false;
        setStatus('玩法图鉴完成。可执行③组装出卡。');
    } catch (e) { setStatus('错误: ' + e.message); }
}

async function onBuild() {
    try {
        const archive = await ensureArchive();
        if (!state.playbook) { state.playbook = await llm(buildPlaybookPrompt(archive)); }
        setStatus('组装世界书条目中…');
        const text = await llm(buildAssemblyPrompt(archive, state.playbook));
        state.entries = parseEntries(text);
        ['#ne_save', '#ne_dl', '#ne_copy'].forEach(s => ($(s).disabled = false));
        setStatus(`组装完成: ${state.entries.length}个条目。可写入世界书/下载JSON/复制文本。`);
    } catch (e) { setStatus('错误: ' + e.message); }
}

async function onSave() {
    setStatus('写入世界书中…');
    const ok = await saveToWI();
    setStatus(ok ? `已写入世界书「${ext.bookName}」(全部蓝灯常驻)。请在世界书面板确认。` :
        '当前版本不支持直写, 已改为下载JSON——请在世界书面板用"导入"选择该文件。');
    if (!ok) downloadBook();
}

jQuery(() => {
    jQuery('#extensions_settings').append(TEMPLATE);
    $('#ne_file').addEventListener('change', async (ev) => {
        const files = Array.from(ev.target.files || []);
        const texts = [];
        for (const f of files) texts.push(await f.text());
        state.novel = texts.join('\n\n');
        $('#ne_text').value = state.novel.slice(0, 3000) + (state.novel.length > 3000 ? `\n…(共${state.novel.length}字)` : '');
        setStatus(`已导入 ${files.length} 个文件, 共${state.novel.length}字`);
    });
    $('#ne_text').addEventListener('input', () => { state.novel = $('#ne_text').value; });
    $('#ne_start').addEventListener('click', onStart);
    $('#ne_abort').addEventListener('click', () => { state.aborted = true; });
    $('#ne_play').addEventListener('click', onPlay);
    $('#ne_build').addEventListener('click', onBuild);
    $('#ne_save').addEventListener('click', onSave);
    $('#ne_dl').addEventListener('click', downloadBook);
    $('#ne_copy').addEventListener('click', async () => {
        await navigator.clipboard.writeText(fullText());
        setStatus('已复制到剪贴板');
    });
});

// --- hotfix3: 文件上传按钮 ---
window.addEventListener('load', () => {
    setTimeout(() => {
        try {
            let inp = document.querySelector('#ne_file');
            const anchor = document.querySelector('#ne_text');
            if (!inp) {
                inp = document.createElement('input');
                inp.type = 'file'; inp.accept = '.txt,.md'; inp.multiple = true;
                inp.id = 'ne_file'; inp.style.display = 'none';
                if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(inp, anchor);
                else document.body.appendChild(inp);
                inp.addEventListener('change', async (ev) => {
                    const files = Array.from(ev.target.files || []);
                    const texts = [];
                    for (const f of files) texts.push(await f.text());
                    state.novel = texts.join('\n\n');
                    $('#ne_text').value = state.novel.slice(0, 3000) + (state.novel.length > 3000 ? `\n…(共${state.novel.length}字)` : '');
                    setStatus(`已导入 ${files.length} 个文件, 共${state.novel.length}字`);
                });
            }
            inp.style.display = 'none';
            if (!document.querySelector('#ne_file_btn')) {
                const btn = document.createElement('button');
                btn.id = 'ne_file_btn'; btn.className = 'menu_button';
                btn.textContent = '📂 选择小说文件';
                btn.style.width = '100%'; btn.style.marginTop = '4px';
                const label = Array.from(document.querySelectorAll('label')).find(l => l.textContent.includes('小说文件'));
                if (label && label.parentNode) label.parentNode.insertBefore(btn, label.nextSibling);
                else if (anchor) anchor.parentNode.insertBefore(btn, anchor);
                btn.addEventListener('click', () => inp.click());
            }
        } catch (e) { console.error('[NE] hotfix3', e); }
    }, 300);
});
