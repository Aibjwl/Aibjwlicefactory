// 智染云 ERP · 业务页面模块：库存（配件 / 染化料）
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['stock'] = {
  data() {
    return {
      departments: [],
      partsKw: '',
      partsMenuOpen: false, partMoves: [], partMoveSummary: { Cnt: 0, Qty: 0, Types: 0 },
      partsInKw: '', partsOutKw: '', pqKw: '', pqWho: '', pqFrom: '', pqTo: '',
      partDoc: { show: false, saving: false, kind: '入库', form: {} },
      partsLowDlg: { show: false },
      dyesMenuOpen: false, dyeMoves: [], dyeMoveSummary: { Cnt: 0, Qty: 0, Types: 0 },
      dyesInKw: '', dyesOutKw: '',
      dyeDoc: { show: false, saving: false, kind: '入库', form: {} },
      dyesKw: '',
      dyesCat: '',
      partsStock: [], partsMoves: [],
      dyesStock: [], dyesMonthIn: 0, dyesMonthOut: 0, partsMonthOut: 0,
      useDlg: { show:false, item:null, kind:'领用', page:'', Qty:1, Reason:'', Who:'' },
      stockDlg: { show:false, saving:false, editing:false, kind:'part', form:{} },
      stockMovesDlg: { show:false, item:null, moves:[] },
      purchaseOrders: [],
    };
  },
  computed: {
    partsSummary() {
      return { types: this.partsStock.length, qty: this.partsStock.reduce((s,p) => s + Number(p.Qty || 0), 0), low: this.partsStock.filter(p => Number(p.Qty) <= Number(p.SafeQty)).length, monthOut: this.partsMonthOut };
    },
    partsLowList() {
      return this.partsStock
        .filter(p => Number(p.Qty) <= Number(p.SafeQty))
        .map(p => ({ ...p, Gap: Number(p.SafeQty) - Number(p.Qty) }))
        .sort((a, b) => (Number(a.Qty) - Number(b.Qty)) || (b.Gap - a.Gap));
    },
    partsFiltered() {
      const kw = (this.partsKw || '').trim().toLowerCase();
      if (!kw) return this.partsStock;
      return this.partsStock.filter(p => [p.Code, p.Name, p.Spec, p.Device].join(',').toLowerCase().includes(kw));
    },
    partDocItem() {
      const id = this.partDoc.form.ItemId;
      return this.partsStock.find(p => p.Id === id) || null;
    },
    partMovesIn() { return this.partMoves.filter(m => m.Kind === '入库'); },
    partMovesOut() { return this.partMoves.filter(m => m.Kind === '领用'); },
    partsInRows() {
      const kw = (this.partsInKw || '').trim().toLowerCase();
      if (!kw) return this.partMovesIn;
      return this.partMovesIn.filter(m => [m.Code, m.Name, m.Spec, m.Reason, m.Operator].join(',').toLowerCase().includes(kw));
    },
    partsInStats() {
      const rows = this.partMovesIn;
      const ym = new Date().toISOString().slice(0, 7);
      const mo = rows.filter(m => String(m.Date || '').startsWith(ym));
      return {
        monthQty: mo.reduce((s, m) => s + Number(m.Qty || 0), 0),
        monthCnt: mo.length,
        types: new Set(rows.map(m => m.ItemId)).size,
        totalQty: rows.reduce((s, m) => s + Number(m.Qty || 0), 0),
      };
    },
    partsOutRows() {
      const kw = (this.partsOutKw || '').trim().toLowerCase();
      if (!kw) return this.partMovesOut;
      return this.partMovesOut.filter(m => [m.Code, m.Name, m.Spec, m.Reason, m.Operator].join(',').toLowerCase().includes(kw));
    },
    partsOutStats() {
      const rows = this.partMovesOut;
      const ym = new Date().toISOString().slice(0, 7);
      const mo = rows.filter(m => String(m.Date || '').startsWith(ym));
      return {
        monthQty: mo.reduce((s, m) => s + Number(m.Qty || 0), 0),
        monthCnt: mo.length,
        types: new Set(rows.map(m => m.ItemId)).size,
        totalQty: rows.reduce((s, m) => s + Number(m.Qty || 0), 0),
      };
    },
    pqWhoOptions() {
      return [...new Set(this.partMovesOut.map(m => String(m.Operator || '').trim()).filter(Boolean))].sort();
    },
    pqRows() {
      const kw = (this.pqKw || '').trim().toLowerCase();
      return this.partMovesOut.filter(m => {
        const d = String(m.Date || '');
        if (this.pqWho && String(m.Operator || '') !== this.pqWho) return false;
        if (this.pqFrom && d < this.pqFrom) return false;
        if (this.pqTo && d > this.pqTo) return false;
        if (kw && ![m.Code, m.Name, m.Spec, m.Reason, m.Operator].join(',').toLowerCase().includes(kw)) return false;
        return true;
      });
    },
    pqStats() {
      const rows = this.pqRows;
      return {
        cnt: rows.length,
        qty: rows.reduce((s, m) => s + Number(m.Qty || 0), 0),
        types: new Set(rows.map(m => m.ItemId)).size,
        who: new Set(rows.map(m => m.Operator).filter(Boolean)).size,
      };
    },
    pqByItem() {
      const map = new Map();
      for (const m of this.pqRows) {
        const k = m.ItemId;
        const o = map.get(k) || { Code: m.Code, Name: m.Name, Spec: m.Spec, Unit: m.Unit, Times: 0, Qty: 0 };
        o.Times += 1;
        o.Qty += Number(m.Qty || 0);
        map.set(k, o);
      }
      return [...map.values()].sort((a, b) => b.Qty - a.Qty);
    },
    dyesSummary() {
      return { types: this.dyesStock.length, value: this.dyesStock.reduce((s,d) => s + Number(d.Qty || 0) * Number(d.Price || 0), 0), low: this.dyesStock.filter(d => Number(d.Qty) <= Number(d.SafeQty)).length, monthOut: this.dyesMonthOut, monthIn: this.dyesMonthIn };
    },
    dyeDocItem() {
      const id = this.dyeDoc.form.ItemId;
      return this.dyesStock.find(d => d.Id === id) || null;
    },
    dyeMovesIn() { return this.dyeMoves.filter(m => m.Kind === '入库'); },
    dyeMovesOut() { return this.dyeMoves.filter(m => m.Kind === '领用'); },
    dyesInRows() {
      const kw = (this.dyesInKw || '').trim().toLowerCase();
      if (!kw) return this.dyeMovesIn;
      return this.dyeMovesIn.filter(m => [m.Code, m.Name, m.Spec, m.Reason, m.Operator].join(',').toLowerCase().includes(kw));
    },
    dyesInStats() {
      const rows = this.dyeMovesIn;
      const ym = new Date().toISOString().slice(0, 7);
      const mo = rows.filter(m => String(m.Date || '').startsWith(ym));
      return {
        monthQty: mo.reduce((s, m) => s + Number(m.Qty || 0), 0),
        monthCnt: mo.length,
        types: new Set(rows.map(m => m.ItemId)).size,
        totalQty: rows.reduce((s, m) => s + Number(m.Qty || 0), 0),
      };
    },
    dyesOutRows() {
      const kw = (this.dyesOutKw || '').trim().toLowerCase();
      if (!kw) return this.dyeMovesOut;
      return this.dyeMovesOut.filter(m => [m.Code, m.Name, m.Spec, m.Reason, m.Operator].join(',').toLowerCase().includes(kw));
    },
    dyesOutStats() {
      const rows = this.dyeMovesOut;
      const ym = new Date().toISOString().slice(0, 7);
      const mo = rows.filter(m => String(m.Date || '').startsWith(ym));
      return {
        monthQty: mo.reduce((s, m) => s + Number(m.Qty || 0), 0),
        monthCnt: mo.length,
        types: new Set(rows.map(m => m.ItemId)).size,
        totalQty: rows.reduce((s, m) => s + Number(m.Qty || 0), 0),
      };
    },
    dyesFiltered() {
      const kw = (this.dyesKw || '').trim().toLowerCase();
      let list = this.dyesCat ? this.dyesStock.filter(d => d.Cat === this.dyesCat) : this.dyesStock;
      if (!kw) return list;
      return list.filter(d => [d.Code, d.Name, d.Spec].join(',').toLowerCase().includes(kw));
    },
    stockAlerts() {
      const mk = (arr, label) => arr.filter(x => Number(x.Qty) <= Number(x.SafeQty))
        .map(x => ({ Kind: label, Name: x.Name, Code: x.Code, Spec: x.Spec || '—', Qty: Number(x.Qty), SafeQty: Number(x.SafeQty), Unit: x.Unit }));
      return [...mk(this.dyesStock, '染化料'), ...mk(this.partsStock, '配件')];
    },
  },
  methods: {
    async loadDepartments() {
      try {
        const r = await this.apiFetch('/api/departments');
        const j = await r.json();
        if (j.ok) this.departments = j.data || [];
      } catch (e) {}
    },
    async loadPartMoves() {
      try {
        const r = await this.apiFetch('/api/stock-moves?kind=part');
        const j = await r.json();
        if (j.ok) { this.partMoves = j.data || []; this.partMoveSummary = j.summary || { Cnt: 0, Qty: 0, Types: 0 }; }
      } catch (e) { /* 静默 */ }
    },
    openPartDoc(kind) {
      this.partDoc.kind = kind;
      this.partDoc.form = { ItemId: null, Qty: 1, Reason: '', Who: this.user ? this.user.name : '' };
      this.partDoc.show = true;
      if (!this.partsStock.length) this.loadStock('part');
    },
    async submitPartDoc() {
      const f = this.partDoc.form;
      const it = this.partsStock.find(p => p.Id === f.ItemId);
      if (!it) return ElementPlus.ElMessage.warning('请先选择配件');
      const n = Number(f.Qty) || 0;
      if (n <= 0) return ElementPlus.ElMessage.warning('数量必须大于 0');
      if (this.partDoc.kind === '领用' && n > Number(it.Qty))
        return ElementPlus.ElMessage.warning(`库存不足，当前仅 ${it.Qty} ${it.Unit}`);
      this.partDoc.saving = true;
      try {
        const r = await this.apiFetch(`/api/stock/${it.Id}/move`, {
          method: 'POST',
          body: JSON.stringify({ Kind: this.partDoc.kind, Qty: n, Reason: f.Reason, Operator: f.Who }),
        });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(`${it.Name} ${this.partDoc.kind} ${n} ${it.Unit} 已登记`);
          this.partDoc.show = false;
          await this.loadStock('part');
          await this.loadPartMoves();
        } else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.partDoc.saving = false;
    },
    resetPartQuery() { this.pqKw = ''; this.pqWho = ''; this.pqFrom = ''; this.pqTo = ''; },
    async loadDyeMoves() {
      try {
        const r = await this.apiFetch('/api/stock-moves?kind=dye');
        const j = await r.json();
        if (j.ok) { this.dyeMoves = j.data || []; this.dyeMoveSummary = j.summary || { Cnt: 0, Qty: 0, Types: 0 }; }
      } catch (e) { /* 静默 */ }
    },
    openDyeDoc(kind) {
      this.dyeDoc.kind = kind;
      this.dyeDoc.form = { ItemId: null, Qty: 1, Reason: '', Who: this.user ? this.user.name : '' };
      this.dyeDoc.show = true;
      if (!this.dyesStock.length) this.loadStock('dye');
    },
    async submitDyeDoc() {
      const f = this.dyeDoc.form;
      const it = this.dyesStock.find(d => d.Id === f.ItemId);
      if (!it) return ElementPlus.ElMessage.warning('请先选择染化料');
      const n = Number(f.Qty) || 0;
      if (!(n > 0)) return ElementPlus.ElMessage.warning('数量必须大于 0');
      if (this.dyeDoc.kind === '领用' && n > Number(it.Qty))
        return ElementPlus.ElMessage.warning(`库存不足，当前仅 ${it.Qty} ${it.Unit}`);
      this.dyeDoc.saving = true;
      try {
        const r = await this.apiFetch(`/api/stock/${it.Id}/move`, {
          method: 'POST',
          body: JSON.stringify({ Kind: this.dyeDoc.kind, Qty: n, Reason: f.Reason, Operator: f.Who }),
        });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(`${it.Name} ${this.dyeDoc.kind} ${n} ${it.Unit} 已登记`);
          this.dyeDoc.show = false;
          await this.loadStock('dye');
          await this.loadDyeMoves();
        } else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.dyeDoc.saving = false;
    },
    openUse(row, kind, page) {
      this.useDlg.item = row; this.useDlg.kind = kind; this.useDlg.page = page;
      this.useDlg.Qty = 1; this.useDlg.Reason = '';
      this.useDlg.Who = this.user ? this.user.name : '';
      this.useDlg.show = true;
    },
    async submitUse() {
      const it = this.useDlg.item;
      if (!it) return;
      const q = Number(this.useDlg.Qty) || 0;
      if (q <= 0) return ElementPlus.ElMessage.warning('请填写数量');
      const kind = this.useDlg.page === 'dyes' ? 'dye' : 'part';
      try {
        const r = await this.apiFetch(`/api/stock/${it.Id}/move`, { method:'POST', body: JSON.stringify({ Kind: this.useDlg.kind, Qty: q, Reason: this.useDlg.Reason, Operator: this.useDlg.Who }) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(`${it.Name} ${this.useDlg.kind} ${q} ${it.Unit} 已登记`);
          this.useDlg.show = false;
          await this.loadStock(kind);
        } else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
    },
    async loadStock(kind) {
      try {
        const r = await this.apiFetch('/api/stock?kind=' + kind);
        const j = await r.json();
        if (j.ok) {
          if (kind === 'dye') { this.dyesStock = j.data || []; this.dyesMonthIn = j.monthIn || 0; this.dyesMonthOut = j.monthOut || 0; }
          else { this.partsStock = j.data || []; this.partsMonthOut = j.monthOut || 0; }
        }
      } catch (e) { /* 静默 */ }
    },
    openStockDlg(kind, row) {
      this.stockDlg.editing = !!row;
      this.stockDlg.kind = kind;
      this.stockDlg.form = row
        ? { Id: row.Id, Code: row.Code, Name: row.Name, Cat: row.Cat || '', Spec: row.Spec || '', Device: row.Device || '', Unit: row.Unit, SafeQty: Number(row.SafeQty), Price: Number(row.Price) }
        : { Id: null, Code: '', Name: '', Cat: kind === 'dye' ? '染料' : '', Spec: '', Device: '', Unit: kind === 'dye' ? 'kg' : '个', SafeQty: 0, Price: 0, Qty: 0 };
      this.stockDlg.show = true;
    },
    async submitStock() {
      const f = this.stockDlg.form;
      if (!f.Name || !String(f.Name).trim()) return ElementPlus.ElMessage.warning('请填写物料名称');
      this.stockDlg.saving = true;
      try {
        const url = this.stockDlg.editing ? `/api/stock/${f.Id}` : '/api/stock';
        const body = this.stockDlg.editing ? f : { ...f, Kind: this.stockDlg.kind };
        const r = await this.apiFetch(url, { method: this.stockDlg.editing ? 'PUT' : 'POST', body: JSON.stringify(body) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(this.stockDlg.editing ? '物料已更新' : '建档成功');
          this.stockDlg.show = false;
          await this.loadStock(this.stockDlg.kind);
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.stockDlg.saving = false;
    },
    delStock(row) {
      ElementPlus.ElMessageBox.confirm(`确定停用物料「${row.Name}」吗？停用后不再显示（历史流水保留）。`, '停用确认', { type:'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/stock/${row.Id}`, { method:'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已停用 ' + row.Name); this.loadStock(row.Kind); }
            else ElementPlus.ElMessage.error(j.message || '操作失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    async showMoves(row) {
      this.stockMovesDlg.item = row; this.stockMovesDlg.moves = []; this.stockMovesDlg.show = true;
      try {
        const r = await this.apiFetch(`/api/stock/${row.Id}/moves`);
        const j = await r.json();
        if (j.ok) this.stockMovesDlg.moves = j.data || [];
      } catch (e) {}
    },
  },
};
