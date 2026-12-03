// 智染云 ERP · 业务页面模块：成品仓库
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['fg'] = {
  data() {
    return {
      fgBatches: [], fgGradeDlg: { show: false, saving: false, batch: null, Grade: '一等品', Location: '' },
      fgMenuOpen: false, fgCodeBatch: null, fgInKw: '',
      fgStock: [],
      fgKw: '',
      fgDlg: { show:false, batch:null, rolls:[] },
      fgCodeEditDlg: { show:false, saving:false, historyLoading:false, batch:null, rolls:[], remark:'', history:[] },
      fgEditDlg: { show:false, saving:false, batch:null, form:{} },
      fgPrint: (function () {
        const defaultElements = [
          { id:'fg_company', type:'text', x:24, y:2, w:52, h:4, content:'{{公司}}', fontSize:17, bold:true, align:'center' },
          { id:'fg_title', type:'text', x:25, y:7, w:50, h:7, content:'成品细码单', fontSize:24, bold:true, align:'center' },
          { id:'fg_meta', type:'text', x:77, y:1, w:19, h:8, content:'NO：{{单号}}\n日期：{{日期}}', fontSize:10, bold:false, align:'right' },
          { id:'fg_info', type:'fgInfo', x:4, y:16, w:92, h:16, fontSize:10, bold:false, align:'left' },
          { id:'fg_rolls', type:'fgRolls', x:4, y:33, w:92, h:44, fontSize:9, bold:false, align:'left' },
          { id:'fg_totals', type:'fgTotals', x:4, y:78, w:92, h:5, fontSize:10, bold:true, align:'left' },
          { id:'fg_time', type:'text', x:55, y:84, w:41, h:4, content:'打印时间：{{打印时间}}', fontSize:9, bold:false, align:'right' },
          { id:'fg_signs', type:'fgSignatures', x:4, y:91, w:92, h:6, fontSize:10, bold:false, align:'left' },
        ];
        const defaults = {
          layoutVersion:11, orientation:'half', paperWidthMm:241, paperHeightMm:140,
          elements: defaultElements,
        };
        let cfg = Object.assign({}, defaults);
        cfg.elements = (Array.isArray(cfg.elements) && cfg.layoutVersion === 11 ? cfg.elements : defaultElements).map(e => Object.assign({}, e));
        return {
          show:false, templateShow:false, batch:null, scale:.62, cfg, defaults,
          printers:[], printerName:'', printerLoading:false, detectedPaper:null,
          selectedElementId:'', showGuides:false, guideX:0, guideY:0,
        };
      })(),
      fgFieldOptions: [
        { label:'公司', token:'{{公司}}' }, { label:'单号', token:'{{单号}}' },
        { label:'日期', token:'{{日期}}' }, { label:'客户', token:'{{客户}}' },
        { label:'客单', token:'{{客单}}' }, { label:'品名', token:'{{品名}}' },
        { label:'缸号', token:'{{缸号}}' }, { label:'批号', token:'{{批号}}' },
        { label:'颜色', token:'{{颜色}}' }, { label:'米数', token:'{{米数}}' },
        { label:'备注', token:'{{备注}}' },
        { label:'打印时间', token:'{{打印时间}}' }, { label:'制单', token:'{{制单}}' },
      ],
    };
  },
  computed: {
    fgListFiltered() {
      const kw = (this.fgKw || '').trim().toLowerCase();
      if (!kw) return this.fgBatches;
      return this.fgBatches.filter(f => [f.BatchNo, f.TankNo, f.Customer, f.FabricName, f.Grade].join(',').toLowerCase().includes(kw));
    },
    fgFirstRate() {
      const checked = this.fgBatches.filter(f => f.Grade !== '待检');
      if (!checked.length) return 0;
      return Math.round(checked.filter(f => f.Grade === '一等品').length / checked.length * 100);
    },
    fgGradableCount() { return this.fgBatches.filter(f => f.Grade !== '待检' && f.Grade !== '回修').length; },
    fgTotalRolls() { return this.fgBatches.reduce((s, f) => s + this.rollCount(f.Meters), 0); },
    fgCodeRolls() { return this.rollsOf(this.fgCodeBatch); },
    fgPrintPaperPx() {
      const w = this.fgOutputDimensions.width, h = this.fgOutputDimensions.height;
      return { w: Math.round(w * 96 / 25.4), h: Math.round(h * 96 / 25.4) };
    },
    fgPaperDimensions() {
      const o = this.fgPrint.cfg.orientation;
      if (o === 'custom') return {
        width: Math.max(50, Number(this.fgPrint.cfg.paperWidthMm) || 241),
        height: Math.max(50, Number(this.fgPrint.cfg.paperHeightMm) || 140),
      };
      return { width:241, height:140 };
    },
    fgOutputDimensions() {
      const detected = this.fgPrint.detectedPaper;
      const design = this.fgPaperDimensions;
      if (!detected || !(Number(detected.widthMm) > 0) || !(Number(detected.heightMm) > 0)) {
        return { width:210, height:297, fit:true, paperName:'A4', detected:false };
      }
      const width = Number(detected.widthMm);
      const height = Number(detected.heightMm);
      const same = Math.abs(width - design.width) < 0.5 && Math.abs(height - design.height) < 0.5;
      return { width, height, fit:!same, paperName:detected.paperName || '当前纸型', detected:true };
    },
    fgPaperLabel() {
      const output = this.fgOutputDimensions;
      const name = output.paperName || '当前纸型';
      return `${name} · ${output.width.toFixed(1)} × ${output.height.toFixed(1)} mm`;
    },
    fgDesignerPaperStyle() {
      const p = this.fgPaperDimensions;
      return {
        width: Math.round(p.width * 96 / 25.4) + 'px',
        height: Math.round(p.height * 96 / 25.4) + 'px',
      };
    },
    fgRulerMarks() {
      const h = this.fgPaperDimensions.height, marks = [];
      for (let mm = 0; mm <= h; mm += 5) marks.push({ mm, pos:mm / h * 100, major:mm % 10 === 0 });
      return marks;
    },
    fgHorizontalRulerMarks() {
      const w = this.fgPaperDimensions.width, marks = [];
      for (let mm = 0; mm <= w; mm += 5) marks.push({ mm, pos:mm / w * 100, major:mm % 10 === 0 });
      return marks;
    },
    selectedFgElement() {
      return (this.fgPrint.cfg.elements || []).find(el => el.id === this.fgPrint.selectedElementId) || null;
    },
    fgPrintPreviewDoc() {
      return this.fgPrint.batch ? this.fgPrintDoc() : '';
    },
    fgInList() {
      const kw = (this.fgInKw || '').trim().toLowerCase();
      const list = this.fgBatches.slice().sort((a, b) => String(b.CreatedAt).localeCompare(String(a.CreatedAt)));
      if (!kw) return list;
      return list.filter(f => [f.BatchNo, f.TankNo, f.Customer, f.FabricName].join(',').toLowerCase().includes(kw));
    },
    fgInMonthRows() {
      const ym = new Date().toISOString().slice(0, 7);
      return this.fgBatches.filter(f => String(f.CreatedAt || '').slice(0, 7) === ym);
    },
    fgInMonthCount() { return this.fgInMonthRows.length; },
    fgInMonthMeters() { return this.fgInMonthRows.reduce((s, f) => s + Number(f.Meters || 0), 0); },
    fgInMonthWeight() { return this.fgInMonthRows.reduce((s, f) => s + Number(f.WeightKg || 0), 0); },
    fgSummary() {
      const list = this.fgStock;
      const meters = list.reduce((s, f) => s + Number(String(f.meters).replace(/,/g, '')), 0);
      const first = list.filter(f => f.grade === '一等品').length;
      return { batches: list.length, meters, firstRate: list.length ? Math.round(first / list.length * 100) : 0 };
    },
    fgFiltered() {
      const kw = (this.fgKw || '').trim().toLowerCase();
      if (!kw) return this.fgStock;
      return this.fgStock.filter(f => [f.tank, f.fab, f.color, f.cust, f.custOrder].join(',').toLowerCase().includes(kw));
    },
  },
  methods: {
    applyFgTemplate(cfg) {
      let next = Object.assign({}, this.fgPrint.defaults);
      if (cfg && typeof cfg === 'object') {
        next = Object.assign(next, cfg);
        if (cfg.layoutVersion !== 11 || !['half', 'custom'].includes(next.orientation)) {
          next.orientation = 'half';
          next.paperWidthMm = 241;
          next.paperHeightMm = 140;
          next.layoutVersion = 11;
        }
      }
      delete next.outputPaper;
      next.elements = (Array.isArray(next.elements) && next.layoutVersion === 11
        ? next.elements
        : this.fgPrint.defaults.elements).map(e => Object.assign({}, e));
      this.fgPrint.cfg = next;
    },
    rollCount(meters) {
      const total = Number(meters) || 0;
      return Math.max(1, Math.min(30, Math.ceil(total / 1200)));
    },
    pickFgCodeRow(row) {
      if (!row) return;
      if (row.Grade === '待检') return ElementPlus.ElMessage.warning(row.BatchNo + ' 尚未检验定等，定等后才能开码单');
      if (row.Grade === '回修') return ElementPlus.ElMessage.warning(row.BatchNo + ' 为回修品，暂不能开码单');
      this.fgCodeBatch = row;
    },
    openFgCodeEdit(row) {
      if (!row) return;
      this.fgCodeEditDlg = {
        show: true, saving: false, historyLoading: false, batch: row,
        remark: row.CodeRemark || '', history: [],
        rolls: this.rollsOf(row).map(r => ({
          no: r.no || '', meters: Number(r.meters) || 0,
          weight: Number(r.weight) || 0, grade: r.grade || '',
        })),
      };
      this.loadFgCodeHistory(row.Id);
    },
    addFgCodeRoll() {
      const dlg = this.fgCodeEditDlg;
      if (dlg.rolls.length >= 30) return ElementPlus.ElMessage.warning('细码单最多 30 卷');
      const no = 'R' + String(dlg.rolls.length + 1).padStart(3, '0');
      dlg.rolls.push({ no, meters: 0, weight: 0, grade: dlg.batch ? dlg.batch.Grade || '' : '' });
    },
    removeFgCodeRoll(index) {
      const dlg = this.fgCodeEditDlg;
      if (dlg.rolls.length <= 1) return ElementPlus.ElMessage.warning('细码单至少保留一卷');
      dlg.rolls.splice(index, 1);
    },
    async saveFgCodeRolls() {
      const dlg = this.fgCodeEditDlg;
      if (!dlg.batch) return;
      const rolls = dlg.rolls.map(r => ({
        no: String(r.no || '').trim(), meters: Number(r.meters),
        weight: Number(r.weight), grade: String(r.grade || '').trim(),
      }));
      const remark = String(dlg.remark || '').trim();
      if (!rolls.length || rolls.some(r => !r.no)) return ElementPlus.ElMessage.warning('卷号不能为空');
      if (new Set(rolls.map(r => r.no)).size !== rolls.length) return ElementPlus.ElMessage.warning('卷号不能重复');
      if (rolls.some(r => !Number.isFinite(r.meters) || r.meters < 0 || !Number.isFinite(r.weight) || r.weight < 0)) {
        return ElementPlus.ElMessage.warning('米数和重量必须是非负数字');
      }
      dlg.saving = true;
      try {
        const r = await this.apiFetch(`/api/fg-batches/${dlg.batch.Id}/code-rolls`, {
          method: 'PUT', body: JSON.stringify({ rolls, remark }),
        });
        const j = await r.json();
        if (j.ok) {
          dlg.batch.RollsJson = JSON.stringify(j.data && j.data.rolls || rolls);
          dlg.batch.CodeRemark = j.data && j.data.remark || remark;
          this.fgCodeBatch = dlg.batch;
          await this.loadFgCodeHistory(dlg.batch.Id);
          ElementPlus.ElMessage.success('细码单及备注已修改');
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      dlg.saving = false;
    },
    async loadFgCodeHistory(batchId) {
      const dlg = this.fgCodeEditDlg;
      if (!dlg.batch || dlg.batch.Id !== batchId) return;
      dlg.historyLoading = true;
      try {
        const r = await this.apiFetch(`/api/fg-batches/${batchId}/code-rolls/history`);
        const j = await r.json();
        if (j.ok && dlg.batch && dlg.batch.Id === batchId) dlg.history = j.data || [];
      } catch (e) {} finally {
        if (dlg.batch && dlg.batch.Id === batchId) dlg.historyLoading = false;
      }
    },
    fgCodeHistoryChange(row) {
      const parts = [];
      if ((row.BeforeRemark || '') !== (row.AfterRemark || '')) parts.push('修改备注');
      try {
        const before = JSON.parse(row.BeforeJson || '{}').rolls || [];
        const after = JSON.parse(row.AfterJson || '{}').rolls || [];
        if (JSON.stringify(before) !== JSON.stringify(after)) parts.push(`分卷 ${before.length} → ${after.length}`);
      } catch (e) {}
      return parts.join('、') || '保存记录';
    },
    openFgCode(row) {
      const total = Number(row.Meters) || 0;
      const n = Math.max(1, Math.min(30, Math.ceil(total / 1200))); // 按每卷约1200米分卷
      const base = Math.floor(total / n);
      const rolls = [];
      for (let i = 0; i < n; i++) rolls.push({ no: 'R' + String(i + 1).padStart(3, '0'), meters: i === n - 1 ? total - base * (n - 1) : base });
      this.fgDlg.batch = row; this.fgDlg.rolls = rolls; this.fgDlg.show = true;
    },
    rollsOf(b) {
      if (!b) return [];
      if (typeof b.RollsJson === 'string' && b.RollsJson.trim()) {
        try {
          const saved = JSON.parse(b.RollsJson);
          if (Array.isArray(saved) && saved.length) {
            return saved.map((r, i) => ({
              no: String(r.no || ('R' + String(i + 1).padStart(3, '0'))),
              meters: Number(r.meters) || 0,
              weight: Number(r.weight) || 0,
              grade: r.grade || b.Grade || '',
            }));
          }
        } catch (e) {}
      }
      const total = Number(b.Meters) || 0;
      const totalW = Number(b.WeightKg) || 0;
      const n = this.rollCount(total);
      const base = Math.floor(total / n);
      const baseW = Math.round((totalW / n) * 10) / 10;
      const rolls = [];
      for (let i = 0; i < n; i++) {
        const last = i === n - 1;
        rolls.push({
          no: 'R' + String(i + 1).padStart(3, '0'),
          meters: last ? Math.round((total - base * (n - 1)) * 10) / 10 : base,
          weight: last ? Math.round((totalW - baseW * (n - 1)) * 10) / 10 : baseW,
          grade: b.Grade || '',
        });
      }
      return rolls;
    },
    fgElementStyle(el) {
      return {
        left: el.x + '%', top: el.y + '%', width: el.w + '%', height: el.h + '%',
        fontSize: el.fontSize + 'px', fontWeight: el.bold ? 700 : 400, textAlign: el.align || 'left',
      };
    },
    fgResolveText(content) {
      const b = this.fgPrint.batch || {};
      const esc = v => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const printTime = new Date().toLocaleString('zh-CN', { hour12:false }).replace(/\//g,'-');
      const map = {
        '{{公司}}': ((this.syscfg.company || '智染云科技') + (this.syscfg.factory ? ' · ' + this.syscfg.factory : '')),
        '{{单号}}': b.BatchNo || '', '{{日期}}': this.nowDate, '{{客户}}': b.Customer || '',
        '{{客单}}': b.BatchNo || '', '{{品名}}': b.FabricName || '', '{{缸号}}': b.TankNo || '',
        '{{批号}}': b.BatchNo || '', '{{颜色}}': b.Color || '—', '{{备注}}': b.CodeRemark || '',
        '{{米数}}': this.fgRollGroups().totalMeters.toFixed(1), '{{打印时间}}': printTime,
        '{{制单}}': this.user ? this.user.name : '',
      };
      let html = esc(content || '');
      for (const [token, value] of Object.entries(map)) html = html.split(token).join(esc(value));
      return html.replace(/\n/g, '<br>');
    },
    fgRollGroups() {
      const rolls = this.rollsOf(this.fgPrint.batch);
      const rowsPerGroup = 12, groupCount = 4;
      const groups = Array.from({ length: groupCount }, (_, gi) => {
        const items = rolls.slice(gi * rowsPerGroup, (gi + 1) * rowsPerGroup);
        return { items, count: items.length, weight: items.reduce((s, r) => s + Number(r.weight || 0), 0) };
      });
      return {
        rolls, groups, rowsPerGroup, groupCount,
        totalWeight: rolls.reduce((s, r) => s + Number(r.weight || 0), 0),
        totalMeters: rolls.reduce((s, r) => s + Number(r.meters || 0), 0),
      };
    },
    fgElementHtml(el) {
      const b = this.fgPrint.batch || {};
      const esc = v => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      if (el.type === 'text') return this.fgResolveText(el.content);
      if (el.type === 'fgInfo') {
        const info = [
          ['客单', b.BatchNo, '缸号', b.TankNo], ['客户', b.Customer, '批号', b.BatchNo],
          ['品名', b.FabricName, '颜色', b.Color || '—'],
          ['规格', b.Grade || '—', '米数', `${this.fgRollGroups().totalMeters.toFixed(1)} 米`],
          ['备注', b.CodeRemark || '—', '', ''],
        ];
        return '<div class="fpo-info">' + info.map(r =>
          `<div class="fpo-info-row"><div><span class="fpo-k">${esc(r[0])}：</span>${esc(r[1])}</div>${r[2] ? `<div><span class="fpo-k">${esc(r[2])}：</span>${esc(r[3])}</div>` : '<div></div>'}</div>`
        ).join('') + '</div>';
      }
      if (el.type === 'fgRolls') {
        const data = this.fgRollGroups();
        const headers = Array.from({ length:data.groupCount }, () => '<th>序</th><th>重量</th>').join('');
        let body = '';
        for (let row = 0; row < data.rowsPerGroup; row++) {
          body += '<tr>';
          data.groups.forEach((g, gi) => {
            const r = g.items[row], seq = gi * data.rowsPerGroup + row + 1;
            body += `<td class="fpo-seq">${r ? seq : ''}</td><td class="fpo-weight">${r ? Number(r.weight || 0).toFixed(1) : ''}</td>`;
          });
          body += '</tr>';
        }
        const subtotal = '<tr class="fpo-subtotal">' + data.groups.map(g =>
          `<td colspan="2">${g.count}匹 ${g.weight.toFixed(1)}公斤</td>`).join('') + '</tr>';
        return '<table class="fpo-roll-table"><thead><tr>' + headers + '</tr></thead><tbody>' + body + '</tbody><tfoot>' + subtotal + '</tfoot></table>';
      }
      if (el.type === 'fgTotals') {
        const data = this.fgRollGroups();
        return '<div class="fpo-total"><span>总计：1缸 ' + data.rolls.length + '匹 ' + data.totalWeight.toFixed(1) + '公斤</span><span>总米数：' + data.totalMeters.toFixed(1) + ' 米</span></div>';
      }
      if (el.type === 'fgSignatures') {
        return '<div class="fpo-signs"><span>制单：' + esc(this.user ? this.user.name : '') + '</span><span>复核：</span><span>司机：</span><span>客户签收：</span></div>';
      }
      return '';
    },
    addFgTextElement() {
      const id = 'fg_text_' + Date.now();
      this.fgPrint.cfg.elements.push({ id, type:'text', x:10, y:10, w:30, h:5, content:'新增文字', fontSize:11, bold:false, align:'left' });
      this.fgPrint.selectedElementId = id;
    },
    addFgFieldElement(field) {
      const id = 'fg_field_' + Date.now();
      this.fgPrint.cfg.elements.push({ id, type:'text', x:10, y:16, w:26, h:5, content:field.token, fontSize:11, bold:false, align:'left' });
      this.fgPrint.selectedElementId = id;
    },
    deleteFgElement() {
      const id = this.fgPrint.selectedElementId;
      if (!id) return;
      this.fgPrint.cfg.elements = this.fgPrint.cfg.elements.filter(el => el.id !== id);
      this.fgPrint.selectedElementId = '';
    },
    resetFgDesignerScroll() {
      this.$nextTick(() => {
        const el = this.$refs.fgDesignerCanvas;
        if (el) el.scrollTo({ left:0, top:0 });
      });
    },
    startFgElementDrag(event, el) {
      if (event.button !== 0) return;
      this.fgPrint.selectedElementId = el.id;
      const paper = event.currentTarget.closest('.flow-design-paper');
      if (!paper) return;
      const rect = paper.getBoundingClientRect();
      const sx = event.clientX, sy = event.clientY, ox = el.x, oy = el.y;
      this.fgPrint.showGuides = true; this.fgPrint.guideX = el.x; this.fgPrint.guideY = el.y;
      const move = ev => {
        el.x = Math.max(0, Math.min(100 - el.w, ox + (ev.clientX - sx) / rect.width * 100));
        el.y = Math.max(0, Math.min(100 - el.h, oy + (ev.clientY - sy) / rect.height * 100));
        this.fgPrint.guideX = el.x; this.fgPrint.guideY = el.y;
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); this.fgPrint.showGuides = false; };
      window.addEventListener('mousemove', move); window.addEventListener('mouseup', up, { once:true });
    },
    startFgElementResize(event, el) {
      if (event.button !== 0) return;
      const paper = event.currentTarget.closest('.flow-design-paper');
      if (!paper) return;
      const rect = paper.getBoundingClientRect();
      const sx = event.clientX, sy = event.clientY, ow = el.w, oh = el.h;
      this.fgPrint.showGuides = true; this.fgPrint.guideX = el.x + el.w; this.fgPrint.guideY = el.y + el.h;
      const move = ev => {
        el.w = Math.max(3, Math.min(100 - el.x, ow + (ev.clientX - sx) / rect.width * 100));
        el.h = Math.max(2, Math.min(100 - el.y, oh + (ev.clientY - sy) / rect.height * 100));
        this.fgPrint.guideX = el.x + el.w; this.fgPrint.guideY = el.y + el.h;
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); this.fgPrint.showGuides = false; };
      window.addEventListener('mousemove', move); window.addEventListener('mouseup', up, { once:true });
    },
    async saveFgTemplate() {
      const saved = await this.saveUserPreference('fgcode_print', this.fgPrint.cfg);
      this.fgPrint.templateShow = false;
      if (saved) ElementPlus.ElMessage.success('成品细码单模板已保存');
      else ElementPlus.ElMessage.error('成品细码单模板保存失败');
    },
    async resetFgTemplate() {
      this.fgPrint.cfg = Object.assign({}, this.fgPrint.defaults, {
        elements: this.fgPrint.defaults.elements.map(e => Object.assign({}, e)),
      });
      this.fgPrint.selectedElementId = '';
      const cleared = await this.deleteUserPreference('fgcode_print');
      if (cleared) ElementPlus.ElMessage.info('已恢复默认细码单模板');
      else ElementPlus.ElMessage.error('恢复默认细码单模板失败');
    },
    printFgCode(batch) {
      const b = batch || (this.page === 'fgCode' ? this.fgCodeBatch : this.fgDlg.batch) || this.fgDlg.batch || this.fgCodeBatch;
      if (!b) return ElementPlus.ElMessage.warning('请先选择要开码单的批次');
      this.fgPrint.batch = b;
      this.fgPrint.show = true;
      this.saveUserPreference('fgcode_print', this.fgPrint.cfg);
      this.loadPrinters();
      this.$nextTick(() => this.fitFgPrintScale());
    },
    fitFgPrintScale() {
      const view = this.$refs.fgPrintView;
      if (!view) return;
      const w = view.clientWidth - 28;
      const p = this.fgPrintPaperPx;
      this.fgPrint.scale = Math.max(.3, Math.min(.85, w / p.w));
    },
    fgPrintParts() {
      const b = this.fgPrint.batch;
      if (!b) return { css: '', inner: '' };
      const cfg = this.fgPrint.cfg;
      const paper = this.fgPaperDimensions;
      const output = this.fgOutputDimensions;
      const elementsHtml = (cfg.elements || []).map(el => {
        const style = [
          'position:absolute', `left:${el.x}%`, `top:${el.y}%`, `width:${el.w}%`, `height:${el.h}%`,
          `font-size:${(Number(el.fontSize || 9) * 0.75).toFixed(2)}pt`, `font-weight:${el.bold ? 700 : 400}`,
          `text-align:${el.align || 'left'}`, 'overflow:hidden', 'white-space:pre-wrap', 'box-sizing:border-box', 'line-height:1.25',
        ].join(';');
        return `<div style="${style}">${this.fgElementHtml(el)}</div>`;
      }).join('');
      const designPage = '<div class="fg-design-page">' + elementsHtml + '</div>';
      let panel = designPage;
      let outputCss = '';
      if (output.fit) {
        const scale = Math.min(output.width / paper.width, output.height / paper.height);
        const copyWidth = paper.width * scale;
        const top = 0;
        const left = (output.width - copyWidth) / 2;
        panel = '<div class="fg-fit-output">' +
          `<div class="fg-fit-copy" style="top:${top.toFixed(3)}mm;left:${left.toFixed(3)}mm;transform:scale(${scale.toFixed(6)})">${designPage}</div>` +
          '</div>';
        outputCss = `.fg-fit-output{position:relative;overflow:hidden;width:${output.width}mm;height:${output.height}mm;background:#fff}` +
          `.fg-fit-copy{position:absolute;left:0;width:${paper.width}mm;height:${paper.height}mm;transform-origin:top left}`;
      }
      const pageCss = `@page{size:${output.width}mm ${output.height}mm;margin:0}`;
      const css = '*{box-sizing:border-box}' +
        'html,body{margin:0;padding:0;background:#fff}' +
        `.fg-design-page{position:relative;overflow:hidden;width:${paper.width}mm;height:${paper.height}mm;background:#fff;color:#000;font-family:SimSun,"宋体",serif}` +
        '.fpo-info{display:grid;grid-template-columns:1fr 1fr;column-gap:10mm;border-top:1px dotted #111;padding-top:1.5mm}' +
        '.fpo-info-row{display:grid;grid-template-columns:1fr 1fr;column-gap:8mm;padding:.6mm 0;border-bottom:1px dotted #777;min-height:5.5mm}' +
        '.fpo-k{font-weight:700}' +
        '.fpo-roll-table{width:100%;border-collapse:collapse;table-layout:fixed}' +
        '.fpo-roll-table th,.fpo-roll-table td{border-bottom:1px dotted #777;border-right:1px dotted #999;padding:.5mm .7mm;height:5.3mm;line-height:1.05;font-size:inherit}' +
        '.fpo-roll-table th{font-weight:700;text-align:center;border-top:1px solid #111;border-bottom:1px solid #111}' +
        '.fpo-roll-table td.fpo-seq{width:6%;text-align:center}.fpo-roll-table td.fpo-weight{width:19%;text-align:right}' +
        '.fpo-roll-table th:nth-child(8n+1),.fpo-roll-table td:nth-child(8n+1){border-left:1px dashed #111}' +
        '.fpo-subtotal td{text-align:center;font-weight:700;border-top:1px solid #111;border-bottom:1px solid #111}' +
        '.fpo-total{display:flex;justify-content:space-between;gap:8mm;padding:1mm 0;border-bottom:1px dotted #111;font-weight:700;font-size:inherit}' +
        '.fpo-signs{display:grid;grid-template-columns:repeat(4,1fr);gap:14mm;font-size:inherit}' +
        '.fpo-signs span{min-height:7mm}' + outputCss;
      return { css: pageCss + css, inner: panel };
    },
    fgPrintDoc() {
      const p = this.fgPrintParts();
      return '<!doctype html><html><head><meta charset="utf-8"><style>' + p.css + '</style></head><body>' + p.inner + '</body></html>';
    },
    async doPrintFgCode() {
      if (!this.fgPrint.batch) return;
      this.saveUserPreference('fgcode_print', this.fgPrint.cfg);
      const html = this.fgPrintDoc();
      const paper = this.fgOutputDimensions;
      if (window.winAPI && window.winAPI.printHtml) {
        try {
          const result = await window.winAPI.printHtml(html, paper.width, paper.height, this.fgPrint.printerName,
            paper.width > paper.height);
          if (result && !result.ok && result.message && !/cancel|取消/i.test(result.message)) {
            ElementPlus.ElMessage.error('打印失败：' + result.message);
          }
        } catch (e) {
          ElementPlus.ElMessage.error('打印失败：' + e.message);
        }
        return;
      }
      const f = document.createElement('iframe');
      f.setAttribute('aria-hidden', 'true');
      f.style.cssText = 'position:fixed;right:0;bottom:0;width:1px;height:1px;border:0;visibility:hidden;';
      document.body.appendChild(f);
      f.onload = () => {
        try { f.contentWindow.focus(); f.contentWindow.print(); }
        catch (e) { ElementPlus.ElMessage.error('调起打印失败：' + e.message); }
        setTimeout(() => { try { f.remove(); } catch (e) {} }, 8000);
      };
      f.srcdoc = html;
    },
    openFgEdit(row) {
      if (!row) return;
      if (row.Status !== '在库') return ElementPlus.ElMessage.warning('已出库成品不能修改库存资料');
      this.fgEditDlg = {
        show: true, saving: false, batch: row,
        form: {
          BatchNo: row.BatchNo, TankNo: row.TankNo || '', Customer: row.Customer || '',
          FabricName: row.FabricName || '', Color: row.Color || '', Grade: row.Grade || '待检',
          Meters: Number(row.Meters) || 0, WeightKg: Number(row.WeightKg) || 0, Location: row.Location || '',
        },
      };
    },
    async submitFgEdit() {
      const dlg = this.fgEditDlg;
      if (!dlg.batch) return;
      const form = dlg.form;
      if (!String(form.Customer || '').trim() || !String(form.FabricName || '').trim()) {
        return ElementPlus.ElMessage.warning('客户和布种不能为空');
      }
      if (!Number.isFinite(Number(form.Meters)) || Number(form.Meters) < 0
        || !Number.isFinite(Number(form.WeightKg)) || Number(form.WeightKg) < 0) {
        return ElementPlus.ElMessage.warning('米数和重量必须是非负数字');
      }
      dlg.saving = true;
      try {
        const r = await this.apiFetch(`/api/fg-batches/${dlg.batch.Id}`, {
          method: 'PUT', body: JSON.stringify(form),
        });
        const j = await r.json();
        if (j.ok) {
          Object.assign(dlg.batch, j.data || {});
          if (this.fgCodeBatch && this.fgCodeBatch.Id === dlg.batch.Id) this.fgCodeBatch = dlg.batch;
          dlg.show = false;
          ElementPlus.ElMessage.success('成品库存已修改');
          this.loadFgBatches();
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      dlg.saving = false;
    },
    fgStatusTag(status) {
      if (status === '待入库') return 'warning';
      if (status === '在库') return 'success';
      return 'info';
    },
    openFgGrade(row) {
      this.fgGradeDlg = { show: true, saving: false, batch: row, Grade: '一等品', Location: row.Location || '' };
    },
    async submitFgGrade() {
      const f = this.fgGradeDlg;
      if (!f.batch) return;
      f.saving = true;
      try {
        const r = await this.apiFetch(`/api/fg-batches/${f.batch.Id}/grade`, { method: 'PUT', body: JSON.stringify({ Grade: f.Grade, Location: f.Location }) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success(f.batch.BatchNo + ' 已定等：' + f.Grade); f.show = false; this.loadFgBatches(); }
        else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      f.saving = false;
    },
    async loadFgBatches() {
      try {
        const r = await this.apiFetch('/api/fg-batches');
        const j = await r.json();
        if (j.ok) this.fgBatches = j.data || [];
      } catch (e) {}
    },
  },
};
