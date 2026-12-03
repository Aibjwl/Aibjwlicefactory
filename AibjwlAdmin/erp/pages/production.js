// 智染云 ERP · 业务页面模块：订单与工序（登记 / 排程 / 流转卡 / 生产追踪）
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['production'] = {
  data() {
    return {
      prodOrders: [], prodOrderLoading: false, prodOrderKw: '', prodOrderStatus: '', paperTubePresets: [],
      productionOverview: { loading: false, summary: {}, orders: [] },
      track: { loading: false, orderId: 0, order: null },
      prodCardQueryKw: '', prodCardQueryPage: 1, prodCardQueryPageSize: 12,
      prodProcessOptions: ['刷翻布','翻布','汽平','坯定','染色','分支','开幅','烘干','定型','成定','预缩','丝光','柔软','防水','抗菌','抗起球','检验','验布','打卷','入库'],
      prodProcessPresets: [],
      prodProcessPickDlg: { show:false, row:null, saving:false, account:'01生产厂', keyword:'', selectedId:null, activeProcess:'', activeStep:-1, dragIndex:null, dragOverIndex:-1, category:'', history:[], Processes:[] },
      prodWork: { month: new Date().toISOString().slice(0, 7), keyword: '', loading: false, records: [], summary: [], stats: {} },
      prodOrderDlg: {
        saving:false, form:{}, rows:[], greyStock:[], greyLoading:false,
        restoringGreySelection:false,
      },
      prodHistoryDlg: { show:false, loading:false, customer:'', list:[], totalQuantity:0 },
      prodScheduleOrder: null, prodScheduleMaterials: [], prodCardSaving: false,
      flowCard: (function () {
        const defaultElements = [
          { id:'copy_no', type:'text', x:3.5, y:1.5, w:11, h:5, content:'2-1', fontSize:16, bold:false, align:'left' },
          { id:'company', type:'text', x:18, y:1, w:54, h:5, content:'{{公司}}', fontSize:20, bold:false, align:'center' },
          { id:'title', type:'text', x:18, y:5.5, w:54, h:4, content:'生产流转卡', fontSize:18, bold:false, align:'center' },
          { id:'barcode', type:'flowBarcode', x:74, y:1, w:23, h:9, fontSize:8, bold:false, align:'center' },
          { id:'meta', type:'text', x:4, y:11, w:43, h:5, content:'客户编号：{{客单}}\n开卡日期：{{开卡日期}}', fontSize:9, bold:false, align:'left' },
          { id:'field_tank', type:'text', x:2, y:16, w:23, h:4, content:'缸号：{{缸号}}', fontSize:9, bold:false, align:'left' },
          { id:'field_customer', type:'text', x:26, y:16, w:23, h:4, content:'客户：{{客户}}', fontSize:9, bold:false, align:'left' },
          { id:'field_order', type:'text', x:50, y:16, w:23, h:4, content:'订单号：{{订单号}}', fontSize:9, bold:false, align:'left' },
          { id:'field_piece_tag', type:'text', x:74, y:16, w:23, h:4, content:'匹号：{{匹号}}', fontSize:9, bold:false, align:'left' },
          { id:'field_customer_order', type:'text', x:2, y:20.5, w:23, h:4, content:'客单：{{客单}}', fontSize:9, bold:false, align:'left' },
          { id:'field_product', type:'text', x:26, y:20.5, w:23, h:4, content:'品名：{{加工品名}}', fontSize:9, bold:false, align:'left' },
          { id:'field_color_name', type:'text', x:50, y:20.5, w:23, h:4, content:'色名：{{本厂色号}}', fontSize:9, bold:false, align:'left' },
          { id:'field_pieces', type:'text', x:74, y:20.5, w:23, h:4, content:'匹数：{{匹数}}', fontSize:9, bold:false, align:'left' },
          { id:'field_width', type:'text', x:2, y:25, w:23, h:4, content:'门幅：{{成品门幅}}', fontSize:9, bold:false, align:'left' },
          { id:'field_weight', type:'text', x:26, y:25, w:23, h:4, content:'克重：{{成品克重}}', fontSize:9, bold:false, align:'left' },
          { id:'field_color_no', type:'text', x:50, y:25, w:23, h:4, content:'色号：{{客户色号}}', fontSize:9, bold:false, align:'left' },
          { id:'field_quantity', type:'text', x:74, y:25, w:23, h:4, content:'数量：{{数量}}', fontSize:9, bold:false, align:'left' },
          { id:'field_process', type:'text', x:2, y:30, w:96, h:4, content:'工艺流程：{{工艺流程}}', fontSize:9, bold:false, align:'left' },
          { id:'production', type:'flowCardMain', x:2, y:35.5, w:96, h:60.5, fontSize:8.5, bold:false, align:'left' },
        ];
        const defaults = {
          layoutVersion:3, orientation:'portrait', paperWidthMm:210, paperHeightMm:297,
          elements: defaultElements, signatures:'开卡,工艺确认,染色,定型,质检,入库',
        };
        let cfg = Object.assign({}, defaults);
        cfg.elements = (Array.isArray(cfg.elements) && cfg.layoutVersion === 3 ? cfg.elements : defaultElements).map(e => Object.assign({}, e));
        return {
          show:false, templateShow:false, verified:false, existing:false, order:null, materials:[],
          cfg, defaults, selectedElementId:'', dragState:null, showGuides:false, guideX:0, guideY:0,
        };
      })(),
      flowFieldOptions: [
        { label:'公司', token:'{{公司}}' }, { label:'缸号', token:'{{缸号}}' },
        { label:'客户', token:'{{客户}}' }, { label:'客单', token:'{{客单}}' },
        { label:'订单号', token:'{{订单号}}' }, { label:'工艺流程', token:'{{工艺流程}}' },
        { label:'加工品名', token:'{{加工品名}}' }, { label:'本厂色号', token:'{{本厂色号}}' },
        { label:'客户色号', token:'{{客户色号}}' }, { label:'成品门幅', token:'{{成品门幅}}' },
        { label:'成品克重', token:'{{成品克重}}' }, { label:'数量', token:'{{数量}}' },
        { label:'匹数', token:'{{匹数}}' }, { label:'匹号', token:'{{匹号}}' },
        { label:'白坯克重', token:'{{白坯克重}}' }, { label:'仓位', token:'{{仓位}}' },
        { label:'纸管', token:'{{纸管}}' }, { label:'缩水方式', token:'{{缩水方式}}' },
        { label:'订单加工要求', token:'{{订单加工要求}}' }, { label:'生产加工要求', token:'{{生产加工要求}}' },
        { label:'备注', token:'{{备注}}' }, { label:'开卡日期', token:'{{开卡日期}}' },
        { label:'打印日期', token:'{{打印日期}}' },
      ],
    };
  },
  computed: {
    prodOrderStats() {
      const list = this.prodOrders || [];
      return {
        total: list.length,
        registered: list.filter(o => o.Status === '已登记').length,
        scheduled: list.filter(o => o.Status === '已排卡' || o.Status === '生产中').length,
        printed: list.filter(o => !!o.CardPrintedAt).length,
        quantity: list.filter(o => o.Status !== '已取消').reduce((s, o) => s + Number(o.Quantity || 0), 0),
      };
    },
    prodOrderGroups() {
      const groups = new Map();
      for (const order of this.prodOrders || []) {
        const key = [
          order.Customer, order.CreatedBy,
          order.CreatedAt || order.CreatedAtText,
        ].map(value => String(value == null ? '' : value)).join('\u001f');
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(order);
      }
      return [...groups.values()].map(orders => {
        if (orders.length === 1) return orders[0];
        const sorted = orders.slice().sort((a, b) => Number(a.Id) - Number(b.Id));
        const first = sorted[0];
        const uniqueText = field => [...new Set(sorted.map(row => String(row[field] || '').trim()).filter(Boolean))];
        const sum = field => sorted.reduce((total, row) => total + Number(row[field] || 0), 0);
        const productNames = uniqueText('ProductName');
        const ourColors = uniqueText('OurColorNo');
        const customerColors = uniqueText('CustomerColorNo');
        const units = uniqueText('Unit');
        const statuses = [...new Set(sorted.map(row => row.Status))];
        const firstNo = String(first.OrderNo || '');
        const lastNo = String(sorted[sorted.length - 1].OrderNo || '');
        let sharedPrefix = 0;
        while (sharedPrefix < firstNo.length && firstNo[sharedPrefix] === lastNo[sharedPrefix]) sharedPrefix++;
        const suffixLength = Math.max(4, lastNo.length - sharedPrefix);
        const orderNoText = firstNo && lastNo
          ? `${firstNo} – ${lastNo.slice(-suffixLength)}` : '—';
        const groupId = `production-order-group:${first.Id}`;
        return {
          Id: groupId, IsGroup: true, CardCount: sorted.length,
          Children: sorted.map(order => Object.assign({}, order, { ParentGroupId: groupId })),
          OrderNoText: orderNoText,
          Customer: first.Customer,
          ProductName: productNames.length === 1 ? productNames[0] : `${productNames.length || 1} 种品名`,
          ProductNameText: productNames.length === 1 ? productNames[0] : productNames.join(' / '),
          OurColorNoText: ourColors.length === 1 ? ourColors[0] : (ourColors.length ? '多种' : ''),
          CustomerColorNoText: customerColors.length === 1 ? customerColors[0] : (customerColors.length ? '多种' : ''),
          Quantity: sum('Quantity'),
          Unit: units[0] || '',
          UnitText: units.length > 1 ? '混合单位' : (units[0] || ''),
          Pieces: sum('Pieces'),
          MaterialCount: sum('MaterialCount'),
          ReservedPieces: sum('ReservedPieces'),
          ReservedMeters: sum('ReservedMeters'),
          Status: statuses.length === 1 ? statuses[0] : '多状态',
          CreatedAt: first.CreatedAt,
          CreatedAtText: first.CreatedAtText,
        };
      });
    },
    prodCardQueryFiltered() {
      const kw = String(this.prodCardQueryKw || '').trim().toLowerCase();
      return (this.prodOrders || []).filter(o => {
        if (!(o.ScheduledAt || o.CardPrintedAt || ['已排卡', '生产中', '已完成'].includes(o.Status))) return false;
        if (!kw) return true;
        return [o.OrderNo, o.Customer, o.ProductName, o.OurColorNo, o.CustomerColorNo, o.ScheduledBy]
          .join(',').toLowerCase().includes(kw);
      });
    },
    prodCardQueryPageRows() {
      const start = (this.prodCardQueryPage - 1) * this.prodCardQueryPageSize;
      return this.prodCardQueryFiltered.slice(start, start + this.prodCardQueryPageSize);
    },
    prodProcessPickFiltered() {
      const kw = String(this.prodProcessPickDlg.keyword || '').trim().toLowerCase();
      if (!kw) return this.prodProcessPresets;
      return this.prodProcessPresets.filter(p =>
        String(p.ProductName || '').toLowerCase().includes(kw) ||
        (p.Processes || []).some(x => String(x).toLowerCase().includes(kw)));
    },
    flowSignatureList() {
      return String(this.flowCard.cfg.signatures || '')
        .split(/[，,]/).map(s => s.trim()).filter(Boolean);
    },
    selectedFlowElement() {
      return (this.flowCard.cfg.elements || []).find(el => el.id === this.flowCard.selectedElementId) || null;
    },
    flowPaperDimensions() {
      const orientation = this.flowCard.cfg.orientation;
      if (orientation === 'landscape') return { width:297, height:210 };
      if (orientation === 'custom') {
        return {
          width: Math.max(50, Number(this.flowCard.cfg.paperWidthMm) || 210),
          height: Math.max(50, Number(this.flowCard.cfg.paperHeightMm) || 297),
        };
      }
      return { width:210, height:297 };
    },
    flowPaperScreenStyle() {
      const paper = this.flowPaperDimensions;
      return {
        width: (paper.width * 96 / 25.4).toFixed(1) + 'px',
        height: (paper.height * 96 / 25.4).toFixed(1) + 'px',
      };
    },
    flowDesignerPaperStyle() {
      return this.flowPaperScreenStyle;
    },
    flowRulerMarks() {
      const height = this.flowPaperDimensions.height;
      const marks = [];
      for (let mm = 0; mm <= height; mm += 5) {
        marks.push({ mm, top: height ? mm / height * 100 : 0, major: mm % 10 === 0 });
      }
      return marks;
    },
    flowHorizontalRulerMarks() {
      const width = this.flowPaperDimensions.width;
      const marks = [];
      for (let mm = 0; mm <= width; mm += 5) {
        marks.push({ mm, left: width ? mm / width * 100 : 0, major: mm % 10 === 0 });
      }
      return marks;
    },
    productionFlowStages() {
      const summary = this.productionOverview.summary || {};
      const orders = this.productionOverview.orders || [];
      return [
        { key:'grey', label:'白胚入库', value:Number(summary.GreyInToday || 0), unit:'批', icon:ElementPlusIconsVue.Box },
        { key:'opened', label:'订单开卡', value:orders.filter(o => ['已排卡','生产中'].includes(o.Status)).length, unit:'单', icon:ElementPlusIconsVue.Postcard },
        { key:'registered', label:'订单登记', value:orders.filter(o => o.Status === '已登记').length, unit:'单', icon:ElementPlusIconsVue.Tickets },
        { key:'scanned', label:'刷卡工序', value:orders.reduce((sum, o) => sum + (Array.isArray(o.WorkRecords) ? o.WorkRecords.length : 0), 0), unit:'次', icon:ElementPlusIconsVue.Histogram },
        { key:'rolled', label:'打卷完成', value:Number(summary.RolledToday || 0), unit:'缸', icon:ElementPlusIconsVue.Refresh },
        { key:'fgIn', label:'成品入库', value:Number(summary.FgInToday || 0), unit:'批', icon:ElementPlusIconsVue.Goods },
        { key:'fgOut', label:'成品出库', value:Number(summary.FgOutToday || 0), unit:'批', icon:ElementPlusIconsVue.Van },
      ];
    },
  },
  methods: {
    applyFlowTemplate(cfg) {
      let next = Object.assign({}, this.flowCard.defaults);
      if (cfg && typeof cfg === 'object' && cfg.layoutVersion === 3) {
        next = Object.assign(next, cfg);
      }
      next.elements = (Array.isArray(next.elements) && next.elements.length
        ? next.elements : this.flowCard.defaults.elements).map(e => Object.assign({}, e));
      this.flowCard.cfg = next;
    },
    prodOrderStatusTag(status) {
      return { '已登记':'warning', '已排卡':'primary', '生产中':'success', '已完成':'info', '已取消':'info' }[status] || 'info';
    },
    prodOrderRowClass({ row }) {
      if (row.IsGroup) return 'prod-order-group-row';
      if (row.ParentGroupId) return 'prod-order-card-row';
      return '';
    },
    toggleProductionOrderGroup(row) {
      if (!row || !row.IsGroup || !this.$refs.prodOrderTable) return;
      this.$refs.prodOrderTable.toggleRowExpansion(row);
    },
    copyHistoryOrderToNew(row) {
      const applyCopy = () => {
        const copied = this.prodOrderRowFromOrder(row);
        const wasEditing = !!this.prodOrderDlg.form.Id;
        if (wasEditing) {
          this.prodOrderDlg.form = { Id:null, OrderNo:'', Customer:row.Customer || this.prodOrderDlg.form.Customer, Remark:row.Remark || '' };
          this.prodOrderDlg.rows = [copied];
        } else {
          this.prodOrderDlg.form.Customer = row.Customer || this.prodOrderDlg.form.Customer;
          const blankIndex = this.prodOrderDlg.rows.findIndex(r => !this.prodOrderRowHasData(r));
          if (blankIndex >= 0) this.prodOrderDlg.rows.splice(blankIndex, 1, copied);
          else this.prodOrderDlg.rows.push(copied);
        }
        this.prodHistoryDlg.show = false;
        ElementPlus.ElMessage.success(`已复制历史订单 ${row.OrderNo}，可修改后保存为新订单`);
      };
      if (!this.prodOrderDlg.form.Id) return applyCopy();
      ElementPlus.ElMessageBox.confirm(
        '当前正在修改已有订单。复制会切换为新增订单，当前尚未保存的修改将被放弃，是否继续？',
        '复制到新增订单',
        { type:'warning', confirmButtonText:'切换并复制', cancelButtonText:'取消' }
      ).then(applyCopy).catch(() => {});
    },
    normalizeProdProcesses(list) {
      return [...new Set((Array.isArray(list) ? list : []).map(x => String(x || '').trim()).filter(Boolean))].slice(0, 30);
    },
    registerProdProcessOptions(list) {
      this.prodProcessOptions = this.normalizeProdProcesses([...(this.prodProcessOptions || []), ...(list || [])]);
    },
    openProdProcessPicker(row) {
      this.prodProcessPickDlg = {
        show:true, row, saving:false, account:'01生产厂', keyword:'', selectedId:null, activeProcess:'', activeStep:-1,
        category:row.ProductName || '', history:[], Processes:(row.Processes || []).slice(),
      };
      this.loadProductionProcessPresets();
    },
    openProdProcessWorkbench() {
      this.prodProcessPickDlg = {
        show:true, row:null, saving:false, account:'01生产厂', keyword:'', selectedId:null,
        activeProcess:'', activeStep:-1, category:'', history:[], Processes:[],
      };
      this.loadProductionProcessPresets();
    },
    toggleProdProcessWorkbench() {
      if (this.prodProcessPickDlg.show) this.closeProdProcessWorkbench();
      else this.openProdProcessWorkbench();
    },
    closeProdProcessWorkbench() {
      this.prodProcessPickDlg.show = false;
    },
    rememberProdProcessPicker() {
      const d = this.prodProcessPickDlg;
      d.history = [...(d.history || []).slice(-19), (d.Processes || []).slice()];
    },
    selectProdProcessPresetForPicker(preset) {
      const d = this.prodProcessPickDlg;
      const next = (preset.Processes || []).slice();
      if (JSON.stringify(d.Processes) !== JSON.stringify(next)) this.rememberProdProcessPicker();
      d.selectedId = preset.Id;
      d.category = preset.ProductName || '';
      d.Processes = next;
      d.activeStep = -1;
      this.registerProdProcessOptions(d.Processes);
    },
    applyProdProcessPickPreset(preset) {
      this.selectProdProcessPresetForPicker(preset);
      if (this.prodProcessPickDlg.row) this.applyProdProcessPicker();
    },
    appendProdProcessFromCatalog(insertAfterCurrent) {
      const d = this.prodProcessPickDlg;
      const processName = d.activeProcess;
      if (!processName) return ElementPlus.ElMessage.warning('请先选择左侧工序');
      if ((d.Processes || []).includes(processName)) return ElementPlus.ElMessage.warning('当前流程已包含该工序');
      this.rememberProdProcessPicker();
      const next = (d.Processes || []).slice();
      const index = insertAfterCurrent && d.activeStep >= 0 && d.activeStep < next.length
        ? d.activeStep + 1 : next.length;
      next.splice(index, 0, processName);
      d.Processes = this.normalizeProdProcesses(next);
      d.activeStep = index;
      this.registerProdProcessOptions(d.Processes);
    },
    removeProdProcessAt(index) {
      const d = this.prodProcessPickDlg;
      if (!Number.isInteger(index) || index < 0 || index >= (d.Processes || []).length) return;
      this.rememberProdProcessPicker();
      d.Processes.splice(index, 1);
      d.activeStep = d.Processes.length ? Math.min(index, d.Processes.length - 1) : -1;
      d.activeProcess = '';
      this.endProdProcessDrag();
    },
    startProdProcessDrag(index, event) {
      const d = this.prodProcessPickDlg;
      d.dragIndex = index;
      d.dragOverIndex = index;
      if (event && event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', String(index));
      }
    },
    overProdProcessDrag(index) {
      const d = this.prodProcessPickDlg;
      if (d.dragIndex != null) d.dragOverIndex = index;
    },
    leaveProdProcessDrag(index) {
      const d = this.prodProcessPickDlg;
      if (d.dragOverIndex === index) d.dragOverIndex = -1;
    },
    dropProdProcess(index) {
      const d = this.prodProcessPickDlg;
      const from = d.dragIndex;
      if (from == null || from === index) {
        this.endProdProcessDrag();
        return;
      }
      const next = (d.Processes || []).slice();
      if (from < 0 || from >= next.length || index < 0 || index >= next.length) {
        this.endProdProcessDrag();
        return;
      }
      this.rememberProdProcessPicker();
      const moved = next.splice(from, 1)[0];
      next.splice(index, 0, moved);
      d.Processes = this.normalizeProdProcesses(next);
      d.activeStep = index;
      d.activeProcess = moved;
      this.registerProdProcessOptions(d.Processes);
      this.endProdProcessDrag();
    },
    endProdProcessDrag() {
      this.prodProcessPickDlg.dragIndex = null;
      this.prodProcessPickDlg.dragOverIndex = -1;
    },
    removeProdProcessFromPicker() {
      const d = this.prodProcessPickDlg;
      const index = d.activeStep;
      if (index < 0 || index >= (d.Processes || []).length) return ElementPlus.ElMessage.warning('请先点击当前流程中的工序');
      this.rememberProdProcessPicker();
      d.Processes.splice(index, 1);
      d.activeStep = Math.min(index, d.Processes.length - 1);
    },
    undoProdProcessPicker() {
      const d = this.prodProcessPickDlg;
      if (!(d.history || []).length) return ElementPlus.ElMessage.warning('没有可撤销的操作');
      d.Processes = d.history.pop().slice();
      d.activeStep = -1;
      this.registerProdProcessOptions(d.Processes);
    },
    newProdProcessFlow() {
      const d = this.prodProcessPickDlg;
      d.selectedId = null;
      d.category = '';
      d.Processes = [];
      d.activeStep = -1;
      d.activeProcess = '';
      d.dragIndex = null;
      d.dragOverIndex = -1;
      d.history = [];
    },
    async saveProdProcessFlow() {
      const d = this.prodProcessPickDlg;
      const productName = String(d.category || '').trim();
      const processes = this.normalizeProdProcesses(d.Processes);
      if (!productName) return ElementPlus.ElMessage.warning('请填写工艺流程类别');
      if (!processes.length) return ElementPlus.ElMessage.warning('请先添加工序');
      d.saving = true;
      try {
        const r = await this.apiFetch('/api/production-process-presets', {
          method:'PUT', body: JSON.stringify({ ProductName:productName, Processes:processes }),
        });
        const j = await r.json();
        if (!j.ok) throw new Error(j.message || '工艺流程保存失败');
        await this.loadProductionProcessPresets();
        const saved = this.prodProcessPresets.find(p => p.ProductName === productName);
        if (saved) d.selectedId = saved.Id;
        d.category = productName;
        d.Processes = processes.slice();
        ElementPlus.ElMessage.success('工艺流程已保存');
      } catch (e) { ElementPlus.ElMessage.error(e.message || '工艺流程保存失败'); }
      d.saving = false;
    },
    deleteProdProcessFlow() {
      const d = this.prodProcessPickDlg;
      if (!d.selectedId) return ElementPlus.ElMessage.warning('请先选择右侧工艺流程');
      ElementPlus.ElMessageBox.confirm(`删除「${d.category || '当前工艺流程'}」？`, '删除流程', {
        type:'warning', confirmButtonText:'删除', cancelButtonText:'取消',
      }).then(async () => {
        try {
          const r = await this.apiFetch(`/api/production-process-presets/${d.selectedId}`, { method:'DELETE' });
          const j = await r.json();
          if (!j.ok) throw new Error(j.message || '工艺流程删除失败');
          await this.loadProductionProcessPresets();
          this.newProdProcessFlow();
          ElementPlus.ElMessage.success('工艺流程已删除');
        } catch (e) { ElementPlus.ElMessage.error(e.message || '工艺流程删除失败'); }
      }).catch(() => {});
    },
    applyProdProcessPicker() {
      const d = this.prodProcessPickDlg;
      if (!d.row) return;
      d.row.Processes = this.normalizeProdProcesses(d.Processes);
      this.registerProdProcessOptions(d.row.Processes);
      d.show = false;
    },
    prodProcessPickRowClass({ row }) {
      return row.Id === this.prodProcessPickDlg.selectedId ? 'prod-process-pick-active' : '';
    },
    applyProdProcessPreset(row) {
      const productName = String(row.ProductName || '').trim();
      const preset = this.prodProcessPresets.find(p =>
        String(p.ProductName || '').trim().toLowerCase() === productName.toLowerCase());
      row.Processes = preset ? (preset.Processes || []).slice() : [];
      if (preset) {
        row.ProductName = preset.ProductName;
        this.registerProdProcessOptions(row.Processes);
      }
    },
    async loadProductionProcessPresets() {
      try {
        const r = await this.apiFetch('/api/production-process-presets');
        const j = await r.json();
        if (!j.ok) throw new Error(j.message || '工艺预设读取失败');
        this.prodProcessPresets = j.data || [];
        this.registerProdProcessOptions([
          ...(j.processOptions || []),
          ...this.prodProcessPresets.flatMap(p => p.Processes || []),
        ]);
      } catch (e) { ElementPlus.ElMessage.error(e.message || '工艺预设读取失败'); }
    },
    async loadProductionOrders() {
      this.prodOrderLoading = true;
      try {
        const r = await this.apiFetch(`/api/production-orders?keyword=${encodeURIComponent(this.prodOrderKw || '')}&status=${encodeURIComponent(this.prodOrderStatus || '')}`);
        const j = await r.json();
        if (j.ok) {
          this.prodOrders = j.data || [];
          if (Array.isArray(j.paperTubePresets)) this.paperTubePresets = j.paperTubePresets;
          if (Array.isArray(j.processOptions) && j.processOptions.length) this.registerProdProcessOptions(j.processOptions);
        }
      } catch (e) { ElementPlus.ElMessage.error('登记订单读取失败'); }
      this.prodOrderLoading = false;
    },
    async loadProductionCardQuery() {
      this.prodOrderLoading = true;
      try {
        const r = await this.apiFetch('/api/production-orders');
        const j = await r.json();
        if (j.ok) {
          this.prodOrders = j.data || [];
          if (Array.isArray(j.paperTubePresets)) this.paperTubePresets = j.paperTubePresets;
        }
        else ElementPlus.ElMessage.error(j.message || '订单白胚记录读取失败');
      } catch (e) { ElementPlus.ElMessage.error('订单白胚记录读取失败'); }
      this.prodOrderLoading = false;
    },
    async loadProductionWork() {
      this.prodWork.loading = true;
      try {
        const r = await this.apiFetch(`/api/production-work/records?month=${encodeURIComponent(this.prodWork.month || '')}&keyword=${encodeURIComponent(this.prodWork.keyword || '')}`);
        const j = await r.json();
        if (!j.ok) throw new Error(j.message || '工序登记读取失败');
        const data = j.data || {};
        this.prodWork.records = data.records || [];
        this.prodWork.summary = data.summary || [];
        this.prodWork.stats = data.stats || {};
      } catch (e) {
        this.prodWork.records = [];
        this.prodWork.summary = [];
        this.prodWork.stats = {};
        ElementPlus.ElMessage.error(e.message || '工序登记读取失败');
      }
      this.prodWork.loading = false;
    },
    exportProductionWork() {
      if (!this.prodWork.summary.length) return;
      const quote = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
      const lines = [
        ['工号', '员工', '部门', '流程', '完成次数', '完成匹数', '整缸数量', '采集重量kg', '单位'],
        ...this.prodWork.summary.map(r => [r.EmployeeNo, r.EmpName, r.Dept, r.ProcessName, r.RecordCount, r.CompletedPieces, r.TotalQuantity, r.TotalWeightKg, r.Unit]),
      ].map(row => row.map(quote).join(','));
      const blob = new Blob(['\ufeff' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `工序登记汇总_${this.prodWork.month}.csv`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    newProdOrderRow() {
      return {
        GreyBatchId:null, BatchNo:'', GreyPieces:0,
        ProductName:'', OurColorNo:'', CustomerColorNo:'', FinishedWidth:'', FinishedGramWeight:'',
        Pieces:null, Quantity:null, Unit:'米', UnitPrice:null, PackageFee:null, Processes:[],
        ProcessRequirements:'', GreyGramWeight:'', PaperTube:'', ShrinkMethod:'', AdditionalRequirements:'',
      };
    },
    prodOrderRowFromOrder(row) {
      return {
        ProductName:row.ProductName || '', OurColorNo:row.OurColorNo || '', CustomerColorNo:row.CustomerColorNo || '',
        FinishedWidth:row.FinishedWidth || '', FinishedGramWeight:row.FinishedGramWeight || '',
        Pieces:Number(row.Pieces || 0), Quantity:Number(row.Quantity || 0), Unit:row.Unit || '米',
        UnitPrice:Number(row.UnitPrice || 0), PackageFee:Number(row.PackageFee || 0),
        Processes:Array.isArray(row.Processes) ? row.Processes.slice() : [],
        ProcessRequirements:row.ProcessRequirements || '', GreyGramWeight:row.GreyGramWeight || '',
        PaperTube:row.PaperTube || '', ShrinkMethod:row.ShrinkMethod || '', AdditionalRequirements:row.AdditionalRequirements || '',
      };
    },
    resetProdOrderDraft(customer) {
      this.prodOrderDlg.form = {
        Id:null, OrderNo:'', Customer:typeof customer === 'string' ? customer : '', Remark:'',
      };
      this.prodOrderDlg.rows = [this.newProdOrderRow()];
      this.prodOrderDlg.greyStock = [];
      this.prodOrderDlg.restoringGreySelection = false;
      this.prodOrderGreySelected = [];
      this.prodOrderDlg.saving = false;
    },
    ensureProdOrderDraft() {
      this.custOptions = this.customers.slice();
      if (!this.prodOrderDlg.rows || !this.prodOrderDlg.rows.length) this.resetProdOrderDraft();
      if (this.prodOrderDlg.form.Customer) this.loadProdOrderGreyStock();
    },
    async onProdOrderCustomerChange() {
      this.prodOrderGreySelected = [];
      this.prodOrderDlg.greyStock = [];
      this.prodOrderDlg.rows = [this.newProdOrderRow()];
      if (this.prodOrderDlg.form.Customer) await this.loadProdOrderGreyStock();
    },
    async openProdOrder(row) {
      this.prodOrderDlg.form = {
        Id: row ? row.Id : null,
        OrderNo: row ? row.OrderNo || '' : '',
        Customer: row ? row.Customer || '' : '',
        Remark: row ? row.Remark || '' : '',
      };
      this.prodOrderDlg.rows = [row ? this.prodOrderRowFromOrder(row) : this.newProdOrderRow()];
      this.prodOrderDlg.greyStock = [];
      this.prodOrderGreySelected = [];
      this.custOptions = this.customers.slice();
      if (row) {
        try {
          const r = await this.apiFetch(`/api/production-orders/${row.Id}`);
          const j = await r.json();
          if (!j.ok) throw new Error(j.message || '订单详情读取失败');
          this.prodOrderDlg.rows = [this.prodOrderRowFromOrder(j.data.order)];
          this.prodOrderGreySelected = (j.data.materials || []).slice();
          this.prodOrderDlg.rows[0].BatchNo = this.prodOrderGreySelected.map(row => row.BatchNo).filter(Boolean).join('、');
          this.prodOrderDlg.rows[0].GreyPieces = this.prodOrderSelectedGreyPieces;
        } catch (e) {
          ElementPlus.ElMessage.error(e.message || '订单详情读取失败');
        }
      }
      if (this.prodOrderDlg.form.Customer) await this.loadProdOrderGreyStock();
      this.$nextTick(() => {
        const card = document.getElementById('prodOrderRegisterCard');
        if (card) card.scrollIntoView({ behavior:'smooth', block:'start' });
      });
    },
    prodRowProcesses(row) {
      return this.normalizeProdProcesses(row.Processes);
    },
    prodOrderRowHasData(row) {
      return ['ProductName','OurColorNo','CustomerColorNo','FinishedWidth','FinishedGramWeight','Pieces','Quantity',
        'UnitPrice','PackageFee','ProcessRequirements','GreyGramWeight','PaperTube','ShrinkMethod','AdditionalRequirements']
        .some(k => row[k] !== '' && row[k] != null && Number(row[k]) !== 0) ||
        this.normalizeProdProcesses(row.Processes).length > 0;
    },
    async saveProductionOrder() {
      const f = this.prodOrderDlg.form;
      if (!String(f.Customer || '').trim()) return ElementPlus.ElMessage.warning('请先选择客户');
      if (!this.prodOrderGreySelected.length) return ElementPlus.ElMessage.warning('请选择该客户的白胚');
      const editing = !!f.Id;
      const rows = editing ? this.prodOrderDlg.rows.slice(0, 1) : this.prodOrderDlg.rows.filter(r => this.prodOrderRowHasData(r));
      if (!rows.length) return ElementPlus.ElMessage.warning('请至少填写一行订单');
      for (let i = 0; i < rows.length; i++) {
        if (!String(rows[i].ProductName || '').trim()) return ElementPlus.ElMessage.warning(`第 ${i + 1} 行缺少客户加工品名`);
        if (!(Number(rows[i].Pieces) > 0)) return ElementPlus.ElMessage.warning(`第 ${i + 1} 行请填写出库匹数，且必须大于 0`);
        const availablePieces = editing
          ? this.prodOrderSelectedGreyPieces
          : Number(rows[i].GreyPieces || 0);
        if (Number(rows[i].Pieces) > availablePieces) {
          return ElementPlus.ElMessage.warning(`${editing ? '出库匹数' : rows[i].BatchNo + ' 出库匹数'}不能超过白胚入库匹数 ${availablePieces}`);
        }
      }
      this.prodOrderDlg.saving = true;
      try {
        const greyBatchIds = editing
          ? this.prodOrderGreySelected.map(row => Number(row.GreyBatchId || row.Id))
          : rows.map(row => Number(row.GreyBatchId)).filter(Boolean);
        const payloadRows = rows.map(r => Object.assign({}, r, {
          ProductName: r.ProductName,
          Processes: this.prodRowProcesses(r),
        }));
        const body = editing
          ? Object.assign({}, payloadRows[0], { Customer:f.Customer, Remark:f.Remark, GreyBatchIds:greyBatchIds })
          : { Customer:f.Customer, Remark:f.Remark, Rows:payloadRows, GreyBatchIds:greyBatchIds };
        const r = await this.apiFetch(editing ? `/api/production-orders/${f.Id}` : '/api/production-orders/batch', {
          method: editing ? 'PUT' : 'POST', body: JSON.stringify(body),
        });
        const j = await r.json();
        if (j.ok) {
          const created = Array.isArray(j.data) ? j.data : (j.data ? [j.data] : []);
          ElementPlus.ElMessage.success(editing ? '订单已更新并重新锁定白胚' : `已登记 ${created.length} 张订单并锁定白胚`);
          this.resetProdOrderDraft(f.Customer);
          await this.loadProductionOrders();
          await this.loadProdOrderGreyStock();
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.prodOrderDlg.saving = false;
    },
    async cancelProductionOrder(row) {
      try {
        const r = await this.apiFetch(`/api/production-orders/${row.Id}`, { method:'DELETE' });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success('订单已作废，白胚已释放');
          await this.loadProductionOrders();
          if (this.prodScheduleOrder && this.prodScheduleOrder.Id === row.Id) {
            this.prodScheduleOrder = null; this.prodScheduleMaterials = [];
          }
          if (this.prodOrderDlg.form.Id === row.Id) this.resetProdOrderDraft(row.Customer);
        } else ElementPlus.ElMessage.error(j.message || '作废失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
    },
    async printProductionOrder(row) {
      if (!row.MaterialCount) return ElementPlus.ElMessage.warning('该订单尚未绑定白胚，请先点击“编辑”选择白胚');
      try {
        const r = await this.apiFetch(`/api/production-orders/${row.Id}`);
        const j = await r.json();
        if (!j.ok) return ElementPlus.ElMessage.error(j.message || '订单读取失败');
        this.prodScheduleOrder = j.data.order;
        this.prodScheduleMaterials = j.data.materials || [];
        if (!this.prodScheduleMaterials.length) {
          return ElementPlus.ElMessage.warning('该订单尚未绑定白胚，请先点击“编辑”选择白胚');
        }
        this.flowCard.show = true;
        this.flowCard.verified = false;
        this.flowCard.existing = !!j.data.order.CardPrintedAt;
        this.flowCard.order = Object.assign({}, this.prodScheduleOrder);
        this.flowCard.materials = this.prodScheduleMaterials.map(item => Object.assign({}, item));
      } catch (e) { ElementPlus.ElMessage.error('订单详情读取失败'); }
    },
    flowElementStyle(el) {
      return {
        left: el.x + '%', top: el.y + '%', width: el.w + '%', height: el.h + '%',
        fontSize: el.fontSize + 'px', fontWeight: el.bold ? 700 : 400, textAlign: el.align || 'left',
      };
    },
    flowResolveText(content) {
      const o = this.flowCard.order || {};
      const m = (this.flowCard.materials || [])[0] || {};
      const esc = v => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const map = {
        '{{公司}}': ((this.syscfg.company || '智染云科技') + (this.syscfg.factory ? ' · ' + this.syscfg.factory : '')),
        '{{缸号}}': o.OrderNo || '', '{{订单号}}': o.OrderNo || '',
        '{{客户}}': o.Customer || '', '{{加工品名}}': o.ProductName || '',
        '{{工艺流程}}': (o.Processes || []).join('-'),
        '{{本厂色号}}': o.OurColorNo || '', '{{客户色号}}': o.CustomerColorNo || '',
        '{{成品门幅}}': o.FinishedWidth || '', '{{成品克重}}': o.FinishedGramWeight || '',
        '{{数量}}': Number(o.Quantity || 0).toLocaleString('zh-CN') + ' ' + (o.Unit || ''),
        '{{匹数}}': o.Pieces || 0, '{{匹号}}': (o.Pieces || 0) + 'P',
        '{{白坯克重}}': o.GreyGramWeight || '', '{{打印日期}}': this.nowDate,
        '{{开卡日期}}': String(o.CreatedAtText || o.CreatedAt || this.nowDate).slice(0, 10),
        '{{客单}}': o.CustomerColorNo || '',
        '{{仓位}}': [m.Warehouse, m.Location].filter(Boolean).join(' / '),
        '{{纸管}}': o.PaperTube || '', '{{缩水方式}}': o.ShrinkMethod || '',
        '{{订单加工要求}}': o.ProcessRequirements || '',
        '{{生产加工要求}}': o.AdditionalRequirements || o.Remark || '',
        '{{备注}}': o.Remark || '',
      };
      let html = esc(content || '');
      for (const [token, value] of Object.entries(map)) html = html.split(token).join(esc(value));
      return html.replace(/\n/g, '<br>');
    },
    flowElementHtml(el) {
      const o = this.flowCard.order || {};
      const esc = v => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      if (el.type === 'text') return this.flowResolveText(el.content);
      if (el.type === 'flowBarcode') {
        const value = String(o.OrderNo || '');
        const widths = [];
        for (let i = 0; i < value.length && widths.length < 54; i++) {
          const code = value.charCodeAt(i);
          widths.push(1 + code % 2, 1, 1 + (code >> 2) % 2, 1);
        }
        return `<div class="flow-barcode-wrap"><div class="flow-barcode-bars">${widths.map(w => `<i style="width:${w}px"></i>`).join('')}</div><div class="flow-barcode-number">${esc(value)}</div></div>`;
      }
      if (el.type === 'flowCardMain') {
        const processes = (o.Processes || []).slice(0, 10);
        const m = (this.flowCard.materials || [])[0] || {};
        const pieces = Number(o.Pieces || 0);
        const quantity = Number(o.Quantity || 0).toLocaleString('zh-CN');
        const position = [m.Warehouse, m.Location].filter(Boolean).join(' ');
        const distribution = `<div class="flow-card-side-content"><div>${pieces}P | ${pieces} / ${quantity}</div><div>仓位:${esc(position || '—')}</div><div>规格:${esc(o.GreyGramWeight || '—')} 备注:${esc(o.Remark || '')}</div></div>`;
        const orderReq = `<div class="flow-card-side-content"><div>纸管：${esc(o.PaperTube || '—')}</div><div>风格样：${esc(o.CustomerColorNo || o.ShrinkMethod || '—')}</div></div>`;
        const productionReq = `<div class="flow-card-side-content">${esc(o.AdditionalRequirements || o.Remark || '—').replace(/\n/g, '<br>')}</div>`;
        let rows = '';
        for (let i = 0; i < 10; i++) {
          rows += `<tr><td class="flow-card-process">${esc(processes[i] || '')}</td><td></td><td></td><td></td><td></td>`;
          if (i === 0) rows += `<td rowspan="4" class="flow-card-side-cell">${distribution}</td>`;
          if (i === 4) rows += `<td rowspan="2" class="flow-card-side-cell"><div class="flow-card-section-title">订单加工要求</div>${orderReq}</td>`;
          if (i === 6) rows += `<td rowspan="4" class="flow-card-side-cell"><div class="flow-card-section-title">生产加工要求</div>${productionReq}</td>`;
          rows += '</tr>';
        }
        return `<table class="flow-card-main-table"><colgroup><col style="width:14%"><col style="width:14%"><col style="width:11%"><col style="width:12%"><col style="width:13%"><col style="width:36%"></colgroup><thead><tr><th>工序</th><th>车号</th><th>机台</th><th>操作员</th><th>日期</th><th>配布生产信息</th></tr></thead><tbody>${rows}</tbody></table>`;
      }
      if (el.type === 'info') {
        const qty = `${Number(o.Quantity||0).toLocaleString('zh-CN')} ${o.Unit || ''} / ${o.Pieces||0} 匹`;
        const priceRow = el.showPrice && this.canSeePricing
          ? `<tr><th>订单数量</th><td>${esc(qty)}</td><th>加工单价 / 包缸费</th><td>¥ ${Number(o.UnitPrice||0).toFixed(2)} / ¥ ${Number(o.PackageFee||0).toFixed(2)}</td></tr>`
          : `<tr><th>订单数量</th><td colspan="3">${esc(qty)}</td></tr>`;
        return `<table class="flow-info-table"><tbody>
          <tr><th>客户加工品名</th><td>${esc(o.ProductName)}</td><th>本厂色号</th><td>${esc(o.OurColorNo||'—')}</td></tr>
          <tr><th>客户色号</th><td>${esc(o.CustomerColorNo||'—')}</td><th>成品门幅 / 克重</th><td>${esc(o.FinishedWidth||'—')} / ${esc(o.FinishedGramWeight||'—')}</td></tr>
          ${priceRow}
          <tr><th>白坯克重</th><td>${esc(o.GreyGramWeight||'—')}</td><th>纸管 / 缩水方式</th><td>${esc(o.PaperTube||'—')} / ${esc(o.ShrinkMethod||'—')}</td></tr>
        </tbody></table>`;
      }
      if (el.type === 'process') {
        return `<table class="flow-info-table"><tbody>
          <tr><th>工艺选项</th><td colspan="3">${esc((o.Processes||[]).join('、') || '—')}</td></tr>
          <tr><th>工艺要求</th><td colspan="3">${esc(o.ProcessRequirements || '—')}</td></tr>
        </tbody></table>`;
      }
      if (el.type === 'other') {
        return `<table class="flow-info-table"><tbody><tr><th>其他加工要求</th><td colspan="3">${esc(o.AdditionalRequirements || o.Remark || '—')}</td></tr></tbody></table>`;
      }
      if (el.type === 'materials') {
        const ms = this.flowCard.materials || [];
        const rows = ms.map((m,i) => `<tr><td>${i+1}</td><td>${esc(m.BatchNo)}</td><td>${esc(m.Customer)}</td><td>${esc(m.FabricName)}</td><td>${Number(m.GreyPieces||m.Pieces||0)}</td><td>${Number(m.Meters||0).toFixed(2)}</td><td>${Number(m.WeightKg||0).toFixed(2)}</td><td>${esc(m.Warehouse||'—')} / ${esc(m.Location||'—')}</td></tr>`).join('');
        const totalMeters = ms.reduce((s,m)=>s+Number(m.Meters||0),0);
        const totalWeight = ms.reduce((s,m)=>s+Number(m.WeightKg||0),0);
        const totalPieces = ms.reduce((s,m)=>s+Number(m.GreyPieces||m.Pieces||0),0);
        return `<div class="flow-material-title">订单白胚批次</div><table class="flow-material-table"><thead><tr><th>序号</th><th>白坯批次</th><th>供坯客户</th><th>布种</th><th>入库匹数</th><th>入库米数</th><th>入库重量kg</th><th>仓库 / 库位</th></tr></thead><tbody>${rows}</tbody></table><div class="flow-total">合计：${ms.length} 批 · ${totalPieces} 匹 · 入库米数 ${totalMeters.toFixed(2)} 米 / 入库重量 ${totalWeight.toFixed(2)} kg</div>`;
      }
      if (el.type === 'signatures') {
        return `<div class="flow-signs">${this.flowSignatureList.map(s => `<span>${esc(s)}：</span>`).join('')}</div>`;
      }
      return '';
    },
    addFlowTextElement() {
      const id = 'text_' + Date.now();
      this.flowCard.cfg.elements.push({
        id, type:'text', x:10, y:10, w:35, h:5, content:'新增文字', fontSize:12, bold:false, align:'left',
      });
      this.flowCard.selectedElementId = id;
    },
    addFlowFieldElement(field) {
      const id = 'field_' + Date.now();
      this.flowCard.cfg.elements.push({
        id, type:'text', x:10, y:16, w:28, h:5, content:field.token, fontSize:12, bold:false, align:'left',
      });
      this.flowCard.selectedElementId = id;
    },
    deleteFlowElement() {
      const id = this.flowCard.selectedElementId;
      if (!id) return;
      this.flowCard.cfg.elements = this.flowCard.cfg.elements.filter(el => el.id !== id);
      this.flowCard.selectedElementId = '';
    },
    startFlowElementDrag(event, el) {
      if (event.button !== 0) return;
      this.flowCard.selectedElementId = el.id;
      const paper = event.currentTarget.closest('.flow-design-paper');
      if (!paper) return;
      const rect = paper.getBoundingClientRect();
      const startX = event.clientX, startY = event.clientY, ox = el.x, oy = el.y;
      this.flowCard.showGuides = true;
      this.flowCard.guideX = el.x;
      this.flowCard.guideY = el.y;
      const move = ev => {
        el.x = Math.max(0, Math.min(100 - el.w, ox + (ev.clientX - startX) / rect.width * 100));
        el.y = Math.max(0, Math.min(100 - el.h, oy + (ev.clientY - startY) / rect.height * 100));
        this.flowCard.guideX = el.x;
        this.flowCard.guideY = el.y;
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        this.flowCard.showGuides = false;
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up, { once:true });
    },
    startFlowElementResize(event, el) {
      if (event.button !== 0) return;
      const paper = event.currentTarget.closest('.flow-design-paper');
      if (!paper) return;
      const rect = paper.getBoundingClientRect();
      const startX = event.clientX, startY = event.clientY, ow = el.w, oh = el.h;
      this.flowCard.showGuides = true;
      this.flowCard.guideX = el.x + el.w;
      this.flowCard.guideY = el.y + el.h;
      const move = ev => {
        el.w = Math.max(3, Math.min(100 - el.x, ow + (ev.clientX - startX) / rect.width * 100));
        el.h = Math.max(2, Math.min(100 - el.y, oh + (ev.clientY - startY) / rect.height * 100));
        this.flowCard.guideX = el.x + el.w;
        this.flowCard.guideY = el.y + el.h;
      };
      const up = () => {
        window.removeEventListener('mousemove', move);
        window.removeEventListener('mouseup', up);
        this.flowCard.showGuides = false;
      };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up, { once:true });
    },
    async saveFlowTemplate() {
      const saved = await this.saveUserPreference('flowcard_print', this.flowCard.cfg);
      this.flowCard.templateShow = false;
      if (saved) ElementPlus.ElMessage.success('流转卡打印模板已保存');
      else ElementPlus.ElMessage.error('流转卡打印模板保存失败');
    },
    async resetFlowTemplate() {
      this.flowCard.cfg = Object.assign({}, this.flowCard.defaults, {
        elements: this.flowCard.defaults.elements.map(e => Object.assign({}, e)),
      });
      this.flowCard.selectedElementId = '';
      const cleared = await this.deleteUserPreference('flowcard_print');
      if (cleared) ElementPlus.ElMessage.info('已恢复默认打印模板');
      else ElementPlus.ElMessage.error('恢复默认打印模板失败');
    },
    async confirmScheduleAndPrint() {
      if (!this.flowCard.verified) return ElementPlus.ElMessage.warning('请先完成人工核对并勾选确认');
      if (!this.prodScheduleOrder || !this.prodScheduleMaterials.length) return ElementPlus.ElMessage.warning('订单白胚不能为空');
      this.prodCardSaving = true;
      try {
        const r2 = await this.apiFetch(`/api/production-orders/${this.prodScheduleOrder.Id}/card-printed`, {
          method:'POST', body: JSON.stringify({ Operator: this.user ? this.user.name : '' }),
        });
        const j2 = await r2.json();
        if (!j2.ok) throw new Error(j2.message || '打印记录失败');
        this.prodScheduleOrder = j2.data.order;
        this.prodScheduleMaterials = j2.data.materials || [];
        this.flowCard.order = j2.data.order;
        this.flowCard.materials = j2.data.materials || [];
        this.flowCard.existing = true;
        await this.loadProductionOrders();
        this.$nextTick(() => this.printProductionFlow());
        ElementPlus.ElMessage.success('流转卡即将打印');
      } catch (e) { ElementPlus.ElMessage.error(e.message || '流转卡打印失败'); }
      this.prodCardSaving = false;
    },
    async openProductionFlow(orderId) {
      try {
        const r = await this.apiFetch(`/api/production-orders/${orderId}`);
        const j = await r.json();
        if (!j.ok) return ElementPlus.ElMessage.error(j.message || '订单读取失败');
        this.flowCard.show = true;
        this.flowCard.verified = true;
        this.flowCard.existing = true;
        this.flowCard.order = j.data.order;
        this.flowCard.materials = j.data.materials || [];
      } catch (e) { ElementPlus.ElMessage.error('流转卡读取失败'); }
    },
    productionFlowParts() {
      const cfg = this.flowCard.cfg || {};
      const paper = this.flowPaperDimensions;
      const elementsHtml = (cfg.elements || []).map(el => {
        const style = [
          'position:absolute', `left:${el.x}%`, `top:${el.y}%`, `width:${el.w}%`, `height:${el.h}%`,
          `font-size:${(Number(el.fontSize || 12) * 0.75).toFixed(2)}pt`, `font-weight:${el.bold ? 700 : 400}`,
          `text-align:${el.align || 'left'}`, 'overflow:hidden', 'white-space:pre-wrap', 'box-sizing:border-box', 'line-height:1.35',
        ].join(';');
        return `<div style="${style}">${this.flowElementHtml(el)}</div>`;
      }).join('');
      const css = `*{box-sizing:border-box}@page{size:${paper.width}mm ${paper.height}mm;margin:0}html,body{margin:0;padding:0;background:#fff;color:#111;font-family:SimSun,"宋体",serif}.sheet{position:relative;overflow:hidden;width:${paper.width}mm;height:${paper.height}mm;background:#fff}.flow-info-table,.flow-material-table,.flow-card-main-table{width:100%;border-collapse:collapse;margin:0;font-size:inherit}th,td{border:.6pt solid #111;padding:1.3mm 1.6mm;vertical-align:top}th{background:#f2f2f2;font-weight:700;text-align:center}.flow-info-table th{width:25mm;text-align:left}.flow-material-table th,.flow-material-table td{text-align:center}.flow-material-title{font-size:1.05em;font-weight:700;margin-bottom:1mm}.flow-total{text-align:right;font-size:.95em;font-weight:700;margin-top:1mm}.flow-signs{display:grid;grid-template-columns:repeat(3,1fr);gap:7mm 13mm;font-size:inherit}.flow-signs span{border-bottom:.6pt solid #111;min-height:9mm;padding-top:3mm}.flow-barcode-wrap{height:100%;display:flex;flex-direction:column;align-items:center}.flow-barcode-bars{height:72%;display:flex;align-items:stretch;justify-content:center;gap:1px;overflow:hidden}.flow-barcode-bars i{display:block;height:100%;background:#000}.flow-barcode-number{margin-top:1mm;font-size:inherit;line-height:1;letter-spacing:1px}.flow-card-main-table{table-layout:fixed}.flow-card-main-table th,.flow-card-main-table td{border:.6pt solid #111;padding:1mm 1.2mm;vertical-align:middle}.flow-card-main-table th{font-weight:400;text-align:center;background:#fff}.flow-card-main-table{height:100%}.flow-card-main-table thead{height:7%}.flow-card-main-table tbody tr{height:9.3%}.flow-card-process{text-align:center;font-weight:500}.flow-card-side-cell{text-align:left;vertical-align:top;padding:1.3mm}.flow-card-side-content{font-size:inherit;line-height:1.35}.flow-card-section-title{text-align:center;padding-bottom:1mm;margin-bottom:1mm;border-bottom:1px solid #111}`;
      const html = `<div class="sheet">${elementsHtml}</div>`;
      return { css, inner: html };
    },
    printProductionFlow() {
      const p = this.productionFlowParts();
      if (!p.inner) return;
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>${p.css}</style></head><body>${p.inner}</body></html>`;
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
    async loadProductionOverview() {
      this.productionOverview.loading = true;
      try {
        const r = await this.apiFetch('/api/production-tracking');
        const j = await r.json();
        if (j.ok && j.data) {
          this.productionOverview.summary = j.data.summary || {};
          this.productionOverview.orders = j.data.orders || [];
        }
      } catch (e) {
        this.productionOverview.orders = [];
      } finally {
        this.productionOverview.loading = false;
      }
    },
    async loadProductionTrack(orderId) {
      if (!orderId) return;
      this.track.loading = true;
      this.track.order = null;
      try {
        const r = await this.apiFetch(`/api/production-tracking/${orderId}`);
        const j = await r.json();
        if (j.ok && j.data) this.track.order = j.data.order || null;
        else ElementPlus.ElMessage.error(j.message || '订单追踪加载失败');
      } catch (e) {
        ElementPlus.ElMessage.error('无法连接服务器');
      } finally {
        this.track.loading = false;
      }
    },
    openProductionTrack(row) {
      if (!row || !row.Id) return;
      this.track.orderId = row.Id;
      this.track.order = null;
      if (this.page === 'prodTrack') this.loadProductionTrack(row.Id);
      else this.page = 'prodTrack';
    },
    openOperatorTask(task) {
      if (task && task.trackId) this.openProductionTrack({ Id: task.trackId });
      else if (task && task.page) this.page = task.page;
    },
    orderPieceRate(row) {
      const total = Number(row && row.Pieces) || 0;
      if (!total) return 0;
      return Math.max(0, Math.min(100, Math.round((Number(row.CompletedPieces) || 0) / total * 100)));
    },
    orderProcessCount(row) {
      if (Array.isArray(row && row.Processes)) return row.Processes.length;
      if (Array.isArray(row && row.ProcessSteps)) return row.ProcessSteps.length;
      return 0;
    },
    orderCompletedProcessCount(row) {
      if (!row) return 0;
      if (Number.isFinite(Number(row.CompletedProcessCount))) return Math.max(0, Number(row.CompletedProcessCount));
      if (Array.isArray(row.ProcessSteps)) return row.ProcessSteps.filter(step => step && step.state === 'done').length;
      return new Set((row.WorkRecords || []).map(record => record && record.ProcessName).filter(Boolean)).size;
    },
    orderProcessRate(row) {
      const total = this.orderProcessCount(row);
      const completed = Math.min(total, this.orderCompletedProcessCount(row));
      return total ? Math.max(0, Math.min(100, Math.round(completed / total * 100))) : 0;
    },
    orderLastActivity(row) {
      if (!row || !row.LastActivityAt) return '暂无刷卡记录';
      return row.Stalled ? `${row.LastActivityAt} · 停滞 ${row.IdleHours}h` : row.LastActivityAt;
    },
  },
};
