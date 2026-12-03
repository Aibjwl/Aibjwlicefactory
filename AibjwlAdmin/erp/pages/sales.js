// 智染云 ERP · 业务页面模块：购销（客户 / 结算 / 司机 / 业务员）
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['sales'] = {
  data() {
    return {
      settleLines: [],
      driverOptions: [],
      customers: [],
      custOptions: [],
      custKw: '',
      custDlg: { show:false, saving:false, editing:false, fromReg:false, listKw:'', form:{ Id:null, Name:'', Title:'', Salesman:'', Type:'客户', Contact:'', Phone:'', Address:'' } },
      custDetail: { show:false, row:null },
    };
  },
  computed: {
    custFiltered() {
      const kw = (this.custKw || '').trim().toLowerCase();
      if (!kw) return this.customers;
      return this.customers.filter(c => [c.Name, c.Contact, c.Phone].join(',').toLowerCase().includes(kw));
    },
    custDlgFiltered() {
      const kw = String(this.custDlg.listKw || '').trim();
      if (!kw) return this.customers;
      return this.customers.filter(c =>
        this.pyMatch(c.Name, kw) ||
        [c.Title, c.Salesman, c.Contact, c.Phone, c.Address].join(' ').toLowerCase().includes(kw.toLowerCase())
      );
    },
    settleSummary() {
      const lines = this.settleLines;
      return {
        total: lines.length,
        pending: lines.filter(l => l.Status === '待确认').length,
        amount: lines.reduce((s, l) => s + Number(l.Amount || 0), 0),
        pendingAmount: lines.filter(l => l.Status === '待确认').reduce((s, l) => s + Number(l.Amount || 0), 0),
        confirmedAmount: lines.filter(l => l.Status === '已确认' || l.Status === '已开票').reduce((s, l) => s + Number(l.Amount || 0), 0),
      };
    },
  },
  methods: {
    async loadDrivers() {
      try {
        const r = await this.apiFetch('/api/employees?role=' + encodeURIComponent('司机'));
        const j = await r.json();
        if (j.ok) this.driverOptions = j.data.filter(e => e.Status === '在职');
      } catch (e) { /* 静默：司机加载失败不阻断页面 */ }
    },
    async loadSalesmen() {
      try {
        const r = await this.apiFetch('/api/employees?role=' + encodeURIComponent('业务员'));
        const j = await r.json();
        if (j.ok) this.salesmanOptions = j.data.filter(e => e.Status === '在职');
      } catch (e) { /* 静默：业务员加载失败不阻断客户录入 */ }
    },
    async openCustomerOrderHistory() {
      const customer = String(this.prodOrderDlg.form.Customer || '').trim();
      if (!customer) return ElementPlus.ElMessage.warning('请先选择客户');
      this.prodHistoryDlg = { show:true, loading:true, customer, list:[], totalQuantity:0 };
      try {
        const qs = new URLSearchParams({ customer });
        if (this.prodOrderDlg.form.Id) qs.set('excludeId', String(this.prodOrderDlg.form.Id));
        const r = await this.apiFetch('/api/production-orders?' + qs.toString());
        const j = await r.json();
        if (!j.ok) {
          this.prodHistoryDlg.loading = false;
          return ElementPlus.ElMessage.error(j.message || '历史订单读取失败');
        }
        this.prodHistoryDlg.list = j.data || [];
        this.prodHistoryDlg.totalQuantity = this.prodHistoryDlg.list
          .filter(o => o.Status !== '已取消')
          .reduce((sum, o) => sum + Number(o.Quantity || 0), 0);
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.prodHistoryDlg.loading = false;
    },
    async loadCustomers() {
      try {
        const r = await this.apiFetch('/api/customers');
        const j = await r.json();
        if (j.ok) { this.customers = j.data; this.custOptions = j.data.slice(); }
      } catch (e) {}
    },
    pyMatch(name, kw) {
      if (!kw) return true;
      kw = kw.toLowerCase();
      if (String(name).toLowerCase().includes(kw)) return true;
      try {
        const full = pinyinPro.pinyin(name, { toneType: 'none', type: 'array' }).join('').toLowerCase();
        const first = pinyinPro.pinyin(name, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase();
        return full.includes(kw) || first.includes(kw);
      } catch (e) { return false; }
    },
    filterCust(q) {
      const kw = (q || '').trim();
      this.custOptions = this.customers.filter(c => this.pyMatch(c.Name, kw));
    },
    openNewCustomer(fromReg) {
      this.custDlg.fromReg = !!fromReg;
      this.custDlg.editing = false;
      this.custDlg.listKw = '';
      this.custDlg.form = { Id:null, Name:'', Title:'', Salesman:'', Type:'客户', Contact:'', Phone:'', Address:'' };
      this.custDlg.show = true;
      if (!this.customers.length) this.loadCustomers();
      this.loadSalesmen();
    },
    openEditCustomer(row) {
      this.custDlg.fromReg = false;
      this.custDlg.editing = true;
      this.custDlg.listKw = '';
      this.custDlg.form = { Id: row.Id, Name: row.Name, Title: row.Title || '', Salesman: row.Salesman || '', Type: row.Type, Contact: row.Contact || '', Phone: row.Phone || '', Address: row.Address || '' };
      this.custDlg.show = true;
      this.loadSalesmen();
    },
    openCustDetail(row) { this.custDetail.row = row; this.custDetail.show = true; },
    async submitCustomer() {
      const f = this.custDlg.form;
      if (!f.Name || !f.Name.trim()) return ElementPlus.ElMessage.warning('请填写客户名称');
      this.custDlg.saving = true;
      try {
        const url = this.custDlg.editing ? `/api/customers/${f.Id}` : '/api/customers';
        const r = await this.apiFetch(url, { method: this.custDlg.editing ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(this.custDlg.editing ? '客户信息已更新' : '客户已创建');
          this.custDlg.show = false;
          await this.loadCustomers();
          if (!this.custDlg.editing && this.page === 'prodOrders') {
            this.prodOrderDlg.form.Customer = j.data.Name;
            ElementPlus.ElMessage.info('已自动选中新客户 ' + j.data.Name);
          }
          if (!this.custDlg.editing && this.custDlg.fromReg) {
            this.regDlg.form.Customer = j.data.Name;
            if (this.page === 'greyIn') {
              this.greyInForm.Customer = j.data.Name;
              ElementPlus.ElMessage.info('已自动选中新客户 ' + j.data.Name);
            } else if (this.regDlg.show) ElementPlus.ElMessage.info('已自动选中新客户 ' + j.data.Name);
          }
        } else ElementPlus.ElMessage.error(j.message);
      } catch (e) { ElementPlus.ElMessage.error('操作失败'); }
      this.custDlg.saving = false;
    },
    delCustomer(row) {
      ElementPlus.ElMessageBox.confirm(`确定停用客户「${row.Name}」吗？停用后不再出现在选择列表中（历史数据保留）。`, '停用确认', { type:'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/customers/${row.Id}`, { method:'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已停用 ' + row.Name); this.loadCustomers(); }
            else ElementPlus.ElMessage.error(j.message);
          } catch (e) { ElementPlus.ElMessage.error('操作失败'); }
        }).catch(() => {});
    },
    async loadSettleLines() {
      try {
        const r = await this.apiFetch('/api/settle-lines');
        const j = await r.json();
        if (j.ok) this.settleLines = j.data || [];
      } catch (e) {}
    },
    async settleStatus(row, status) {
      const label = status === '已确认' ? '确认对账' : status === '已开票' ? '登记开票' : '重置';
      try {
        const r = await this.apiFetch(`/api/settle-lines/${row.Id}/status`, { method: 'PUT', body: JSON.stringify({ Status: status }) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success(row.FgBatchNo + ' ' + label + '成功'); this.loadSettleLines(); }
        else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
    },
  },
};
