// 智染云 ERP · 业务页面模块：白胚仓库
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
const { createApp } = Vue;
const newGreyInDetail = () => ({
  BatchNo: '', FabricName: '', PackageCount: null, Quantity: null,
  RackNo: '', Location: '', Color: '', Remark: '',
});
const GREY_RECENT_COLUMN_DEFAULTS = [
  { key:'BatchNo', label:'订单号', width:90 },
  { key:'InType', label:'类型', width:90, kind:'tag' },
  { key:'Customer', label:'客户', minWidth:110 },
  { key:'FabricName', label:'布种', minWidth:100 },
  { key:'Pieces', label:'匹数', width:70, align:'right' },
  { key:'Meters', label:'米数', width:70, align:'right' },
  { key:'WeightKg', label:'重量', width:70, align:'right' },
  { key:'RackNo', label:'架子', width:70, kind:'rack' },
  { key:'Location', label:'库位', width:70, kind:'location' },
  { key:'CreatedAt', label:'时间', width:105 },
];
const GREY_RECENT_COLUMN_STORAGE_KEY = 'erp_grey_recent_column_order_v1';
function loadGreyRecentColumns() {
  const byKey = new Map(GREY_RECENT_COLUMN_DEFAULTS.map(c => [c.key, c]));
  try {
    const saved = JSON.parse(localStorage.getItem(GREY_RECENT_COLUMN_STORAGE_KEY) || '[]');
    if (Array.isArray(saved)) {
      const ordered = saved.map(key => byKey.get(key)).filter(Boolean);
      return [...ordered, ...GREY_RECENT_COLUMN_DEFAULTS.filter(c => !saved.includes(c.key))];
    }
  } catch (e) {}
  return GREY_RECENT_COLUMN_DEFAULTS.slice();
}

window.ERP_MIXINS['grey'] = {
  data() {
    return {
      greyStock: [],
      prodOrderGreySelected: [],
    greyList: [], greyKw: '', greyLoading: false, greyOffline: false,
      greyRecentColumns: loadGreyRecentColumns(), greyRecentColumnDragKey: '', greyRecentColumnDropKey: '',
      greyFabricCatalog: [],
      greyOutKw: '', greyOutWh: '',
      greyMenuOpen: false, greyInSaving: false,
      greyInTypes: ['正常入库', '退货回修(本厂原因)', '退货回修(客户原因)', '客户退仓', '本厂经销入库'],
      greyInForm: { InType: '正常入库', Warehouse: '', Origin: '', Salesman: '', Driver: '', Unloader: '', Customer: '', Unit: '公斤', Details: [newGreyInDetail()] },
      greyEditId: null,
      greyEditOriginal: null,
      regDlg: { show:false, saving:false, form:{ InType:'正常入库', Warehouse:'', Location:'', Origin:'', Driver:'', Unloader:'', Customer:'', FabricName:'', Pieces:null, Meters:null, WeightKg:null, Remark:'' } },
      outDlg: { show:false, saving:false, batch:null, ToTank:'', Operator:'', Remark:'' },
      detailDlg: { show:false, batch:null, logs:[] },
      greyStats: {},
    };
  },
  computed: {
    greyInMonth() {
      const d = new Date();
      const prefix = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      const short = String(d.getMonth() + 1).padStart(2, '0') + '-';
      return (this.greyList || []).filter(b => {
        const t = String(b.CreatedAt || '');
        return t.indexOf(prefix) === 0 || (/^\d{2}-/.test(t) && t.slice(0, 3) === short);
      }).length;
    },
    greyInTotals() {
      const rows = this.greyInForm.Details || [];
      const round = n => Math.round((Number(n) || 0) * 100) / 100;
      return {
        packages: round(rows.reduce((s, d) => s + Number(d.PackageCount || 0), 0)),
        quantity: round(rows.reduce((s, d) => s + Number(d.Quantity || 0), 0)),
      };
    },
    prodOrderSelectedGreyPieces() {
      return (this.prodOrderGreySelected || [])
        .reduce((sum, row) => sum + Number(row.GreyPieces || row.Pieces || 0), 0);
    },
    greyRecent() { return (this.greyList || []).slice(0, 15); },
    detailBatchGreyRows() {
      try {
        const rows = JSON.parse(this.detailDlg.batch && this.detailDlg.batch.DetailsJson || '[]');
        return Array.isArray(rows) ? rows : [];
      } catch (e) { return []; }
    },
    greyInStock() { return (this.greyList || []).filter(b => b.Status === '在库'); },
    greyWarehouseOptions() {
      return [...new Set((this.greyList || []).map(b => b.Warehouse).filter(Boolean))].sort();
    },
    greyOutFiltered() {
      const kw = String(this.greyOutKw || '').trim().toLowerCase();
      return this.greyInStock.filter(b => {
        if (this.greyOutWh && b.Warehouse !== this.greyOutWh) return false;
        if (!kw) return true;
        return [b.BatchNo, b.Customer, b.FabricName, b.Driver, b.Remark, b.Location, b.Warehouse, this.greyRackNoText(b)]
          .join(' ').toLowerCase().includes(kw);
      });
    },
    greyQueryRows() { return this.greyList || []; },
    locOptions() {
      const s = [];
      for (const z of ['A', 'B', 'C']) for (let i = 1; i <= 12; i++) s.push(z + '-' + String(i).padStart(2, '0'));
      return s;
    },
  },
  methods: {
    prodOrderRowForGrey(grey, template) {
      const row = this.newProdOrderRow();
      const meters = Number(grey.Meters || 0);
      const weight = Number(grey.WeightKg || 0);
      row.GreyBatchId = Number(grey.Id);
      row.BatchNo = grey.BatchNo || '';
      row.GreyPieces = Number(grey.Pieces || 0);
      row.ProductName = grey.FabricName || '';
      row.Pieces = Number(grey.Pieces || 0);
      row.Quantity = meters > 0 ? meters : (weight > 0 ? weight : row.Pieces);
      row.Unit = meters > 0 ? '米' : (weight > 0 ? '公斤' : '匹');
      if (template) {
        ['OurColorNo','CustomerColorNo','FinishedWidth','FinishedGramWeight','UnitPrice','PackageFee',
          'Processes','ProcessRequirements','GreyGramWeight','PaperTube','ShrinkMethod','AdditionalRequirements']
          .forEach(key => {
            row[key] = Array.isArray(template[key]) ? template[key].slice() : (template[key] || '');
          });
      }
      if (!row.Processes.length) this.applyProdProcessPreset(row);
      return row;
    },
    prodCanSelectOrderGrey(row) {
      if (!this.prodOrderDlg.form.Id) return true;
      const selected = this.prodOrderGreySelected || [];
      if (!selected.length) return true;
      return selected.some(item => item.Id === row.Id) ||
        selected.every(item => item.FabricName === row.FabricName);
    },
    onProdOrderGreySelection(rows) {
      const first = rows[0];
      const mixed = first && rows.some(row => row.FabricName !== first.FabricName);
      if (mixed && this.prodOrderDlg.form.Id) {
        ElementPlus.ElMessage.warning('同一张订单只能选择同一种布种，请按布种分开登记');
        const allowed = rows.filter(row => row.FabricName === first.FabricName);
        this.prodOrderDlg.restoringGreySelection = true;
        this.$nextTick(() => {
          const table = this.$refs.prodOrderGreyTable;
          if (table) {
            table.clearSelection();
            allowed.forEach(row => table.toggleRowSelection(row, true));
          }
          this.prodOrderGreySelected = allowed;
          this.prodOrderDlg.restoringGreySelection = false;
        });
        return;
      }
      this.prodOrderGreySelected = rows;
      if (this.prodOrderDlg.restoringGreySelection) return;
      if (!this.prodOrderDlg.form.Id) {
        if (!rows.length) {
          this.prodOrderDlg.rows = [this.newProdOrderRow()];
          return;
        }
        const existing = new Map((this.prodOrderDlg.rows || [])
          .filter(row => row.GreyBatchId)
          .map(row => [Number(row.GreyBatchId), row]));
        const template = (this.prodOrderDlg.rows || []).find(row => row.GreyBatchId) || this.prodOrderDlg.rows[0] || null;
        this.prodOrderDlg.rows = rows.map(row =>
          existing.get(Number(row.Id)) || this.prodOrderRowForGrey(row, template));
        return;
      }
      const orderRow = this.prodOrderDlg.rows[0];
      if (!orderRow) return;
      if (!rows.length) {
        orderRow.ProductName = '';
        orderRow.Pieces = null;
        orderRow.Quantity = null;
        orderRow.Unit = '米';
        return;
      }
      orderRow.ProductName = rows.length === 1 ? (first.FabricName || '') : `按 ${rows.length} 批白胚分别生成订单`;
      orderRow.Pieces = rows.reduce((sum, row) => sum + Number(row.Pieces || 0), 0);
      const totalMeters = rows.reduce((sum, row) => sum + Number(row.Meters || 0), 0);
      const totalWeight = rows.reduce((sum, row) => sum + Number(row.WeightKg || 0), 0);
      orderRow.Quantity = totalMeters > 0 ? totalMeters : (totalWeight > 0 ? totalWeight : orderRow.Pieces);
      orderRow.Unit = totalMeters > 0 ? '米' : (totalWeight > 0 ? '公斤' : '匹');
      this.applyProdProcessPreset(orderRow);
    },
    async loadProdOrderGreyStock() {
      const customer = String(this.prodOrderDlg.form.Customer || '').trim();
      if (!customer) {
        this.prodOrderDlg.greyStock = [];
        this.prodOrderGreySelected = [];
        return;
      }
      this.prodOrderDlg.greyLoading = true;
      try {
        const qs = new URLSearchParams({
          customer,
        });
        if (this.prodOrderDlg.form.Id) qs.set('orderId', String(this.prodOrderDlg.form.Id));
        const r = await this.apiFetch('/api/production-orders/grey-stock?' + qs.toString());
        const j = await r.json();
        if (!j.ok) throw new Error(j.message || '白胚库存读取失败');
        this.prodOrderDlg.greyStock = j.data || [];
        const selectedIds = new Set((this.prodOrderGreySelected || [])
          .map(row => Number(row.GreyBatchId || row.Id)));
        this.prodOrderDlg.restoringGreySelection = true;
        await this.$nextTick();
        const table = this.$refs.prodOrderGreyTable;
        if (table) {
          table.clearSelection();
          this.prodOrderDlg.greyStock
            .filter(row => selectedIds.has(Number(row.Id)))
            .forEach(row => table.toggleRowSelection(row, true));
        }
        this.prodOrderDlg.restoringGreySelection = false;
      } catch (e) {
        this.prodOrderDlg.restoringGreySelection = false;
        ElementPlus.ElMessage.error(e.message || '白胚库存读取失败');
      }
      this.prodOrderDlg.greyLoading = false;
    },
    async searchGrey() {
      this.greyKw = String(this.greyKw || '').trim();
      await this.loadGrey();
      if (this.greyKw && !this.greyOffline && !this.greyQueryRows.length) {
        ElementPlus.ElMessage.warning('没有找到匹配的白胚批次');
      }
    },
    greyStatusTag(row) {
      if (row.Status === '出库') return 'success';
      if (row.Status === '已排卡') return 'warning';
      return 'primary';
    },
    greyDetailRows(row) {
      try {
        const details = JSON.parse(row && row.DetailsJson || '[]');
        return Array.isArray(details) ? details : [];
      } catch (e) { return []; }
    },
    greyRackNoText(row) {
      const rows = this.greyDetailRows(row);
      const value = rows.map(d => String(d.RackNo || '').trim()).filter(Boolean);
      return value.length ? [...new Set(value)].join('、') : '—';
    },
    greyLocationText(row) {
      const rows = this.greyDetailRows(row);
      const value = rows.map(d => String(d.Location || '').trim()).filter(Boolean);
      return value.length ? [...new Set(value)].join('、') : (row && row.Location || '—');
    },
    startGreyRecentColumnDrag(event, key) {
      this.greyRecentColumnDragKey = key;
      this.greyRecentColumnDropKey = key;
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', key);
      }
    },
    endGreyRecentColumnDrag() {
      this.greyRecentColumnDragKey = '';
      this.greyRecentColumnDropKey = '';
    },
    leaveGreyRecentColumn(key) {
      if (this.greyRecentColumnDropKey === key) this.greyRecentColumnDropKey = '';
    },
    moveGreyRecentColumn(key, offset) {
      const from = this.greyRecentColumns.findIndex(c => c.key === key);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= this.greyRecentColumns.length) return;
      const next = this.greyRecentColumns.slice();
      const [column] = next.splice(from, 1);
      next.splice(to, 0, column);
      this.setGreyRecentColumns(next);
    },
    dropGreyRecentColumn(event, targetKey) {
      const sourceKey = this.greyRecentColumnDragKey || (event.dataTransfer && event.dataTransfer.getData('text/plain'));
      if (!sourceKey || sourceKey === targetKey) return this.endGreyRecentColumnDrag();
      const from = this.greyRecentColumns.findIndex(c => c.key === sourceKey);
      if (from < 0) return this.endGreyRecentColumnDrag();
      const next = this.greyRecentColumns.slice();
      const [column] = next.splice(from, 1);
      const to = next.findIndex(c => c.key === targetKey);
      if (to < 0) return this.endGreyRecentColumnDrag();
      next.splice(to, 0, column);
      this.setGreyRecentColumns(next);
      this.endGreyRecentColumnDrag();
    },
    setGreyRecentColumns(columns) {
      this.greyRecentColumns = columns;
      try {
        localStorage.setItem(GREY_RECENT_COLUMN_STORAGE_KEY, JSON.stringify(columns.map(c => c.key)));
      } catch (e) {}
    },
    async loadGrey() {
      this.greyLoading = true;
      this.loadStats();
      try {
        const qs = new URLSearchParams({ keyword: this.greyKw || '' });
        if (this.page === 'greyQuery') qs.set('limit', '12');
        const r = await this.apiFetch('/api/grey-batches?' + qs.toString());
        const j = await r.json();
        this.greyList = j.data || [];
        this.greyOffline = false;
      } catch (e) {
        this.greyOffline = true;
        if (!this.greyList.length) {
          this.greyList = this.greyStock.map(s => ({
            Id: Math.random(), BatchNo: s.code, Source: s.cust.includes('自购') ? '自购' : '来料加工',
            Customer: s.cust, FabricName: s.fab, Meters: s.meters, WeightKg: s.weight,
            Location: s.loc, CreatedAt: '11-05 10:00',
          }));
        }
      } finally { this.greyLoading = false; this.buildNotices(); }
    },
    async loadGreyFabricOptions() {
      try {
        const r = await this.apiFetch('/api/grey-batches/fabric-options');
        const j = await r.json();
        if (j.ok) this.greyFabricCatalog = j.data || [];
      } catch (e) {}
    },
    greyFabricMatchScore(query, text) {
      const q = String(query || '').trim().toLowerCase();
      const value = String(text || '').trim().toLowerCase();
      if (!q || !value) return 0;
      if (value === q) return 1000;
      if (value.startsWith(q)) return 900 - Math.min(100, value.length - q.length);
      const index = value.indexOf(q);
      if (index >= 0) return 800 - index * 10 - Math.min(50, value.length);
      let qi = 0;
      for (const ch of value) {
        if (qi < q.length && ch === q[qi]) qi++;
      }
      const orderedRatio = qi / q.length;
      const chars = [...new Set(q)];
      const overlapRatio = chars.filter(ch => value.includes(ch)).length / chars.length;
      const score = Math.max(orderedRatio * 500, overlapRatio * 300);
      return score >= 300 ? score : 0;
    },
    searchGreyFabricSuggestions(query, cb) {
      const ranked = (this.greyFabricCatalog || [])
        .map(value => ({ value, score: this.greyFabricMatchScore(query, value) }))
        .filter(item => item.score > 0)
        .sort((a, b) => b.score - a.score || a.value.localeCompare(b.value, 'zh-CN'))
        .slice(0, 8)
        .map(item => ({ value: item.value }));
      cb(ranked);
    },
    async loadGreyInBatchNos() {
      if (this.greyEditId) return;
      try {
        const count = Math.max(1, this.greyInForm.Details.length);
        const r = await this.apiFetch(`/api/grey-batches/next-nos?count=${count}`);
        const j = await r.json();
        if (j.ok) this.greyInForm.Details.forEach((row, i) => { row.BatchNo = j.data[i] || row.BatchNo || ''; });
      } catch (e) {
        this.greyInForm.Details.forEach(row => { row.BatchNo = row.BatchNo || ''; });
      }
    },
    openRegister() {
      this.regDlg.form = { InType:'正常入库', Warehouse: this.defaultWarehouse, Location:'', Origin:'', Driver:'', Unloader:'', Customer:'', FabricName:'', Pieces:null, Meters:null, WeightKg:null, Remark:'' };
      this.custOptions = this.customers.slice();
      this.regDlg.show = true;
    },
    async submitRegister() {
      const f = this.regDlg.form;
      if (!f.Warehouse) return ElementPlus.ElMessage.warning('请选择进仓仓库');
      if (!f.Customer || !f.FabricName) return ElementPlus.ElMessage.warning('请填写客户与布种');
      if (!(Number(f.Pieces) > 0)) return ElementPlus.ElMessage.warning('请填写入库匹数');
      if (!(Number(f.Meters) > 0) && !(Number(f.WeightKg) > 0)) return ElementPlus.ElMessage.warning('米数与重量至少填写一项');
      this.regDlg.saving = true;
      try {
        const r = await this.apiFetch('/api/grey-batches', { method:'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success('登记成功，批次号 ' + j.data.BatchNo);
          this.regDlg.show = false; this.loadGrey();
        } else ElementPlus.ElMessage.error(j.message);
      } catch (e) { ElementPlus.ElMessage.error('后端服务未启动，无法保存'); }
      this.regDlg.saving = false;
    },
    syncGreySalesman(name) {
      const c = (this.customers || []).find(x => x.Name === name);
      if (c && c.Salesman) this.greyInForm.Salesman = c.Salesman;
    },
    addGreyInDetail() {
      if (this.greyEditId) return;
      this.greyInForm.Details.push(newGreyInDetail());
      this.loadGreyInBatchNos();
    },
    removeLastGreyInDetail() {
      if (this.greyEditId) return;
      if (this.greyInForm.Details.length <= 1) return;
      this.greyInForm.Details.pop();
      this.loadGreyInBatchNos();
    },
    async submitGreyIn() {
      const f = this.greyInForm;
      if (!f.Customer) return ElementPlus.ElMessage.warning('请选择客户');
      if (this.greyEditId) return this.submitGreyInEdit();
      const details = (f.Details || []).filter(d =>
        [d.FabricName, d.Color, d.PackageCount, d.Quantity, d.RackNo, d.Location, d.Remark]
          .some(v => v !== '' && v !== null && v !== undefined));
      if (!details.length) return ElementPlus.ElMessage.warning('请至少填写一行入库明细');
      for (let i = 0; i < details.length; i++) {
        if (!String(details[i].FabricName || '').trim()) return ElementPlus.ElMessage.warning(`第 ${i + 1} 行请填写布种（订单品名）`);
        if (!(Number(details[i].PackageCount) > 0)) return ElementPlus.ElMessage.warning(`第 ${i + 1} 行入库匹数必须大于 0`);
        if (!(Number(details[i].Quantity) > 0)) return ElementPlus.ElMessage.warning(`第 ${i + 1} 行总数量必须大于 0`);
      }
      this.greyInSaving = true;
      let savedCount = 0;
      const savedNos = [];
      try {
        for (const detail of details) {
          const payload = {
            BatchNo: detail.BatchNo,
            InType: f.InType,
            Warehouse: f.Warehouse || this.defaultWarehouse,
            Origin: f.Origin,
            Salesman: f.Salesman,
            Driver: f.Driver,
            Unloader: f.Unloader,
            Customer: f.Customer,
            Unit: f.Unit,
            Details: [detail],
          };
          const r = await this.apiFetch('/api/grey-batches', { method: 'POST', body: JSON.stringify(payload) });
          const j = await r.json();
          if (!j.ok) throw new Error(j.message || '保存失败');
          savedNos.push(j.data.BatchNo);
          savedCount++;
        }
        ElementPlus.ElMessage.success(`已保存 ${savedCount} 张入库单：${savedNos.join('、')}`);
        this.greyInForm = {
          InType: f.InType, Warehouse: f.Warehouse, Origin: '',
          Salesman: f.Salesman, Driver: f.Driver, Unloader: f.Unloader, Customer: f.Customer,
          Unit: f.Unit, Details: [newGreyInDetail()],
        };
        this.loadGreyInBatchNos();
        this.loadGreyFabricOptions();
        this.loadGrey();
      } catch (e) {
        if (savedCount) this.greyInForm.Details = details.slice(savedCount).map(d => Object.assign({}, d));
        this.loadGreyInBatchNos();
        this.loadGrey();
        ElementPlus.ElMessage.error(`${e.message}${savedCount ? `；已保存前 ${savedCount} 行` : ''}`);
      }
      this.greyInSaving = false;
    },
    greyInTypeTag(t) {
      if (t === '正常入库') return 'success';
      if (t === '本厂经销入库') return 'primary';
      if (t === '客户退仓') return 'danger';
      if (t && t.startsWith('退货回修')) return 'warning';
      return 'info';
    },
    async openDetail(row) {
      this.detailDlg.show = true; this.detailDlg.batch = null; this.detailDlg.logs = [];
      try {
        const r = await this.apiFetch(`/api/grey-batches/${row.Id}`);
        const j = await r.json();
        if (j.ok) { this.detailDlg.batch = j.data.batch; this.detailDlg.logs = j.data.logs; }
      } catch (e) { ElementPlus.ElMessage.error('加载详情失败'); }
    },
    openOut(row) {
      this.outDlg.batch = row;
      this.outDlg.ToTank = ''; this.outDlg.Remark = '';
      this.outDlg.Operator = this.user ? this.user.name : '';
      this.outDlg.show = true;
    },
    async submitOut() {
      if (!this.outDlg.ToTank) return ElementPlus.ElMessage.warning('请填写出库去向');
      this.outDlg.saving = true;
      try {
        const r = await this.apiFetch(`/api/grey-batches/${this.outDlg.batch.Id}/outbound`, { method:'POST', body: JSON.stringify({ ToTank: this.outDlg.ToTank, Operator: this.outDlg.Operator, Remark: this.outDlg.Remark }) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(this.outDlg.batch.BatchNo + ' 已出库至 ' + this.outDlg.ToTank);
          this.outDlg.show = false; this.loadGrey();
        } else ElementPlus.ElMessage.error(j.message);
      } catch (e) { ElementPlus.ElMessage.error('操作失败'); }
      this.outDlg.saving = false;
    },
    openEdit(row) {
      const detail = (this.greyDetailRows(row)[0]) || {};
      const unit = row.Unit === '米' || (!row.Unit && Number(row.Meters) > 0) ? '米' : '公斤';
      this.greyEditId = row.Id;
      this.greyEditOriginal = { Meters: Number(row.Meters) || 0, WeightKg: Number(row.WeightKg) || 0 };
      this.greyInForm = {
        InType: row.InType || '正常入库',
        Warehouse: row.Warehouse || '',
        Origin: row.Origin || '',
        Salesman: row.Salesman || '',
        Driver: row.Driver || '',
        Unloader: row.Unloader || '',
        Customer: row.Customer || '',
        Unit: unit,
        Details: [{
          BatchNo: row.BatchNo,
          FabricName: row.FabricName || detail.FabricName || '',
          Color: detail.Color || row.Color || '',
          PackageCount: Number(row.Pieces || detail.PackageCount || 0),
          Quantity: unit === '米' ? Number(row.Meters || detail.Quantity || 0) : Number(row.WeightKg || 0),
          RackNo: detail.RackNo || '',
          Location: row.Location || detail.Location || '',
          Remark: row.Remark || detail.Remark || '',
        }],
      };
      this.custOptions = this.customers.slice();
      if (this.page !== 'greyIn') this.page = 'greyIn';
      this.$nextTick(() => {
        const content = document.querySelector('.content');
        if (content) content.scrollTo({ top: 0, behavior: 'smooth' });
      });
    },
    cancelGreyInEdit() {
      this.greyEditId = null;
      this.greyEditOriginal = null;
      this.greyInForm = {
        InType: '正常入库', Warehouse: this.defaultWarehouse, Origin: '',
        Salesman: '', Driver: '', Unloader: '', Customer: '', Unit: '公斤', Details: [newGreyInDetail()],
      };
      this.loadGreyInBatchNos();
    },
    async submitGreyInEdit() {
      const f = this.greyInForm;
      const detail = (f.Details || [])[0] || {};
      if (!detail.FabricName || !f.Customer) return ElementPlus.ElMessage.warning('请填写客户与布种');
      if (!(Number(detail.PackageCount) > 0)) return ElementPlus.ElMessage.warning('请填写入库匹数');
      if (!(Number(detail.Quantity) > 0)) return ElementPlus.ElMessage.warning('请填写入库数量');
      const original = this.greyEditOriginal || {};
      const payload = {
        InType: f.InType,
        Warehouse: f.Warehouse || this.defaultWarehouse,
        Origin: f.Origin,
        Salesman: f.Salesman,
        Driver: f.Driver,
        Unloader: f.Unloader,
        Customer: f.Customer,
        FabricName: detail.FabricName,
        Color: detail.Color,
        Pieces: Number(detail.PackageCount),
        Meters: f.Unit === '米' ? Number(detail.Quantity) || 0 : Number(original.Meters) || 0,
        WeightKg: f.Unit === '公斤' ? Number(detail.Quantity) || 0 : Number(original.WeightKg) || 0,
        RackNo: detail.RackNo,
        Location: detail.Location,
        Remark: detail.Remark,
        Unit: f.Unit,
      };
      this.greyInSaving = true;
      try {
        const r = await this.apiFetch(`/api/grey-batches/${this.greyEditId}`, { method:'PUT', body: JSON.stringify(payload) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success('已保存修改');
          this.cancelGreyInEdit();
          this.loadGreyFabricOptions();
          this.loadGrey();
        } else ElementPlus.ElMessage.error(j.message);
      } catch (e) { ElementPlus.ElMessage.error('操作失败'); }
      this.greyInSaving = false;
    },
    greyMore(cmd, row) {
      if (cmd === 'void') this.voidGrey(row);
    },
    voidGrey(row) {
      ElementPlus.ElMessageBox.confirm(`确定作废批次 ${row.BatchNo}（${row.Customer}）吗？作废后不再显示在列表中。`, '作废确认', { type:'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/grey-batches/${row.Id}`, { method:'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已作废'); this.loadGrey(); }
          } catch (e) { ElementPlus.ElMessage.error('后端服务未启动'); }
        }).catch(() => {});
    },
  },
};
