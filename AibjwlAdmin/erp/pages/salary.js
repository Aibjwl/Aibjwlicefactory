// 智染云 ERP · 业务页面模块：薪资管理
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['salary'] = {
  data() {
    return {
      salesmanOptions: [],
      sal: { month: new Date().toISOString().slice(0, 7), list: [], loading: false, generating: false },
      salDlg: { show:false, saving:false, form:{} },
    };
  },
  computed: {
    salSummary() {
      const list = this.sal.list;
      return {
        count: list.length,
        net: list.reduce((s, x) => s + Number(x.NetPay || 0), 0),
        ot: list.reduce((s, x) => s + Number(x.OtPay || 0), 0),
        confirmed: list.filter(x => x.Status !== '草稿').length,
        paid: list.filter(x => x.Status === '已发放').length,
      };
    },
  },
  methods: {
    openSalary() {
      this.page = 'hr'; this.hrView = 'salary';
      this.loadSalaries();
    },
    async loadSalaries() {
      this.sal.loading = true;
      try {
        const r = await this.apiFetch('/api/salaries?month=' + this.sal.month);
        const j = await r.json();
        if (j.ok) this.sal.list = j.data || [];
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.sal.loading = false;
    },
    generateSalaries() {
      ElementPlus.ElMessageBox.confirm(
        `为 ${this.sal.month} 的全部在职员工生成工资单？\n基本工资取自员工档案，加班费按当月考勤下班打卡自动折算（1.5 倍时薪），已生成的记录会跳过。`,
        '生成工资单', { type:'warning' })
        .then(async () => {
          this.sal.generating = true;
          try {
            const r = await this.apiFetch('/api/salaries/generate', { method:'POST', body: JSON.stringify({ Month: this.sal.month }) });
            const j = await r.json();
            if (j.ok) {
              ElementPlus.ElMessage.success(`已生成 ${j.created} 张工资单（跳过 ${j.skipped} 张已存在 · ${j.otFromAttendance} 人有加班记录）`);
              await this.loadSalaries();
            } else ElementPlus.ElMessage.error(j.message || '生成失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
          this.sal.generating = false;
        }).catch(() => {});
    },
    openSalDlg(row) {
      this.salDlg.form = { Id: row.Id, EmpName: row.EmpName, Dept: row.Dept, BasePay: Number(row.BasePay), OtHours: Number(row.OtHours), Bonus: Number(row.Bonus), Deduction: Number(row.Deduction), Insurance: Number(row.Insurance), Remark: row.Remark || '', Status: row.Status };
      this.salDlg.show = true;
    },
    async submitSal() {
      const f = this.salDlg.form;
      this.salDlg.saving = true;
      try {
        const r = await this.apiFetch(`/api/salaries/${f.Id}`, { method:'PUT', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success('工资单已更新'); this.salDlg.show = false; await this.loadSalaries(); }
        else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.salDlg.saving = false;
    },
    salStatus(row, to) {
      const tip = { '已确认': `确认「${row.EmpName}」${this.sal.month} 工资单？确认后金额锁定，仅发放前可调整。`, '已发放': `标记「${row.EmpName}」${this.sal.month} 工资为已发放？发放后不可再修改。` }[to];
      ElementPlus.ElMessageBox.confirm(tip, '状态确认', { type:'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/salaries/${row.Id}/status`, { method:'PUT', body: JSON.stringify({ Status: to }) });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已' + to); this.loadSalaries(); }
            else ElementPlus.ElMessage.error(j.message || '操作失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    exportSalCsv() {
      const head = ['姓名', '部门', '月份', '基本工资', '加班时数', '加班费', '奖金', '扣款', '社保', '实发', '状态', '备注'];
      const rows = this.sal.list.map(x => [x.EmpName, x.Dept || '', x.Month, x.BasePay, x.OtHours, x.OtPay, x.Bonus, x.Deduction, x.Insurance, x.NetPay, x.Status, x.Remark || '']);
      const csv = '\ufeff' + [head, ...rows].map(r => r.map(c => '"' + String(c ?? '').replace(/"/g, '""') + '"').join(',')).join('\r\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `工资单_${this.sal.month}.csv`;
      a.click();
      URL.revokeObjectURL(a.href);
    },
    delSalary(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除「${row.EmpName}」${row.Month} 的工资单（草稿）吗？`, '删除确认', { type:'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/salaries/${row.Id}`, { method:'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadSalaries(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
  },
};
