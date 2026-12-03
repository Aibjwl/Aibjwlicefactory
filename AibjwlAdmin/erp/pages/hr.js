// 智染云 ERP · 业务页面模块：人事行政（员工 / 部门 / 人事角色）
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['hr'] = {
  data() {
    return {
      employees: [], empKw: '', deptMngShow: false, selectedDept: '',
      impDlg: { show: false, busy: false, result: null },
      accounts: [], acctForm: { Username: '', Password: '', Role: '操作员' }, acctSaving: false,
      expDlg: { show: false, scope: 'all', checked: ['姓名', '性别', '部门', '职位', '手机号', '入职日期', '状态', '备注'] },
      empFieldMap: { '姓名': 'Name', '性别': 'Gender', '部门': 'Dept', '职位': 'Position', '工号': 'EmployeeNo', '手机号': 'Phone', '身份证号': 'IdCard', '出生日期': 'Birthday', '籍贯': 'NativePlace', '婚姻': 'MaritalStatus', '学历': 'Education', '入职日期': 'HireDate', '紧急联系人': 'EmergencyContact', '紧急电话': 'EmergencyPhone', '工资卡号': 'BankAccount', '状态': 'Status', '备注': 'Remark' },
      empCsvHeaders: ['姓名', '性别', '部门', '职位', '工号', '手机号', '身份证号', '出生日期', '籍贯', '婚姻', '学历', '入职日期', '紧急联系人', '紧急电话', '工资卡号', '状态', '备注'],
      deptDlg: { show: false, saving: false, form: {} },
      empDlg: { show: false, saving: false, form: {} },
      hrView: 'main',
      hrRoles: [],
      roleDlg: { show: false, saving: false, form: {} },
      roleMemDlg: { show: false, saving: false, role: null, kw: '', sel: [] },
    };
  },
  computed: {
    empFiltered() {
      const kw = (this.empKw || '').trim().toLowerCase();
      if (!kw) return this.employees;
      return this.employees.filter(e => [e.Name, e.Dept, e.Position, e.Phone].join(',').toLowerCase().includes(kw));
    },
    roleMemCandidates() {
      const kw = (this.roleMemDlg.kw || '').trim().toLowerCase();
      const inRole = new Set((this.roleMemDlg.role && this.roleMemDlg.role.members || []).map(m => m.Id));
      return this.employees.filter(e => e.Status === '在职' && (!kw || [e.Name, e.Dept, e.Position].join(',').toLowerCase().includes(kw)))
        .sort((a, b) => (inRole.has(b.Id) ? 1 : 0) - (inRole.has(a.Id) ? 1 : 0));
    },
    empAcct() {
      if (!this.empDlg.form.Id) return null;
      return this.accounts.find(a => a.EmployeeId === this.empDlg.form.Id) || null;
    },
    attDepts() { return [...new Set(this.att.emps.map(e => e.Dept).filter(Boolean))]; },
    attEmpsFiltered() {
      return this.att.dept ? this.att.emps.filter(e => e.Dept === this.att.dept) : this.att.emps;
    },
    expAllCols: {
      get() { return this.expDlg.checked.length === this.empCsvHeaders.length; },
      set(v) { this.expDlg.checked = v ? [...this.empCsvHeaders] : []; }
    },
    expRowsCount() {
      return this.employees.filter(e => this.expDlg.scope === 'all' || e.Status === this.expDlg.scope).length;
    },
    deptStaff() {
      if (!this.selectedDept) return [];
      const rank = e => /厂长|总经理|董事长/.test(e.Position || '') ? -1 : /主管|经理|班长|组长/.test(e.Position || '') ? 0 : 1;
      return this.employees.filter(e => e.Dept === this.selectedDept && e.Status === '在职')
        .sort((a, b) => rank(a) - rank(b) || String(a.HireDate || '').localeCompare(String(b.HireDate || '')));
    },
    deptList() {
      const names = [...new Set([...this.departments.map(d => d.Name), ...this.employees.filter(e => e.Status === '在职').map(e => e.Dept)])];
      return names;
    },
  },
  methods: {
    openDept(row) {
      this.deptDlg.form = row ? { Id: row.Id, Name: row.Name, Leader: row.Leader || '', Remark: row.Remark || '' }
                              : { Id: null, Name: '', Leader: '', Remark: '' };
      this.deptDlg.show = true;
    },
    async submitDept() {
      const f = this.deptDlg.form;
      if (!f.Name || !f.Name.trim()) return ElementPlus.ElMessage.warning('请填写部门名称');
      this.deptDlg.saving = true;
      try {
        const r = await this.apiFetch(f.Id ? `/api/departments/${f.Id}` : '/api/departments',
          { method: f.Id ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(f.Id ? '已保存' : '已新增部门');
          this.deptDlg.show = false;
          this.loadDepartments();
          this.loadEmployees();
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.deptDlg.saving = false;
    },
    removeDept(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除部门「${row.Name}」吗？（部门下有在职员工时不可删除）`, '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/departments/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadDepartments(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    async loadEmployees() {
      try {
        const r = await this.apiFetch('/api/employees');
        const j = await r.json();
        if (j.ok) this.employees = j.data || [];
      } catch (e) {}
    },
    csvCell(v) {
      const s = String(v == null ? '' : v);
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    },
    parseCsv(text) {
      text = text.replace(/^\uFEFF/, '');
      const rows = []; let row = [], cell = '', inQ = false;
      for (let i = 0; i < text.length; i++) {
        const ch = text[i];
        if (inQ) {
          if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else inQ = false; }
          else cell += ch;
        } else if (ch === '"') inQ = true;
        else if (ch === ',') { row.push(cell); cell = ''; }
        else if (ch === '\n' || ch === '\r') {
          if (ch === '\r' && text[i + 1] === '\n') i++;
          row.push(cell); rows.push(row); row = []; cell = '';
        } else cell += ch;
      }
      if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
      return rows.filter(r => r.some(c => String(c).trim() !== ''));
    },
    exportEmp() { this.expDlg.show = true; },
    doExportEmp() {
      const cols = this.expDlg.checked;
      if (!cols.length) return ElementPlus.ElMessage.warning('请至少勾选一列');
      const rows = this.employees.filter(e => this.expDlg.scope === 'all' || e.Status === this.expDlg.scope);
      if (!rows.length) return ElementPlus.ElMessage.warning('所选范围内没有员工');
      const lines = [cols.map(this.csvCell).join(',')];
      rows.forEach(e => lines.push(cols.map(c => this.csvCell(e[this.empFieldMap[c]])).join(',')));
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '员工名单_' + new Date().toISOString().slice(0, 10) + '.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      this.expDlg.show = false;
      ElementPlus.ElMessage.success('已导出 ' + rows.length + ' 条员工记录（' + cols.length + ' 列）');
    },
    importEmp() { this.impDlg.show = true; this.impDlg.result = null; },
    downloadEmpTemplate() {
      const sample = [
        ['张三', '男', '生产部', '挡车工', '13800000001', '330621199001011234', '1990-01-01', '浙江绍兴', '未婚', '高中', '2026-01-01', '张父', '13900000001', '6222020000000000000', '在职', '示例行 · 导入前请删除'],
        ['李四', '女', '质检部', '检验员', '13800000002', '', '', '', '未婚', '大专', '2026-02-01', '', '', '', '在职', ''],
      ];
      const lines = [this.empCsvHeaders.map(this.csvCell).join(',')];
      sample.forEach(r => lines.push(r.map(this.csvCell).join(',')));
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = '员工导入模板.csv';
      a.click();
      URL.revokeObjectURL(a.href);
      ElementPlus.ElMessage.success('模板已下载（含 2 行示例，导入前请删除示例行）');
    },
    async onEmpImportFile(ev) {
      const file = ev.target.files[0];
      ev.target.value = '';
      if (!file) return;
      let rows;
      try { rows = this.parseCsv(await file.text()); }
      catch (e) { this.impDlg.result = { error: '读取文件失败，请确认是 UTF-8 编码的 CSV 文件' }; return; }
      if (rows.length < 2) { this.impDlg.result = { error: '文件为空或缺少数据行' }; return; }
      const head = rows[0].map(h => h.trim());
      for (const n of ['姓名', '部门']) {
        if (!head.includes(n)) { this.impDlg.result = { error: `缺少必需列「${n}」，请按模板表头填写（可先下载导入模板）` }; return; }
      }
      const key = { '姓名': 'Name', '性别': 'Gender', '部门': 'Dept', '职位': 'Position', '工号': 'EmployeeNo', '手机号': 'Phone', '身份证号': 'IdCard', '出生日期': 'Birthday', '籍贯': 'NativePlace', '婚姻': 'MaritalStatus', '学历': 'Education', '入职日期': 'HireDate', '紧急联系人': 'EmergencyContact', '紧急电话': 'EmergencyPhone', '工资卡号': 'BankAccount', '状态': 'Status', '备注': 'Remark' };
      const list = rows.slice(1).map(r => {
        const o = {};
        head.forEach((h, i) => { if (key[h]) o[key[h]] = String(r[i] || '').trim(); });
        return o;
      });
      this.impDlg.busy = true;
      try {
        const r = await this.apiFetch('/api/employees/import', { method: 'POST', body: JSON.stringify({ rows: list }) });
        const j = await r.json();
        if (j.ok) {
          this.impDlg.result = { total: list.length, inserted: j.inserted, skipped: j.skipped, errors: j.errors || [] };
          this.loadEmployees();
        } else this.impDlg.result = { error: j.message || '导入失败' };
      } catch (e) { this.impDlg.result = { error: '无法连接服务器' }; }
      this.impDlg.busy = false;
    },
    openHrRoles() {
      this._hrBack = 'main';
      this.page = 'hr';
      this.hrView = 'roles';
      this.loadHrRoles();
    },
    async loadHrRoles() {
      try {
        const r = await this.apiFetch('/api/hr-roles');
        const j = await r.json();
        if (j.ok) this.hrRoles = j.data;
      } catch (e) { ElementPlus.ElMessage.error('角色列表加载失败'); }
    },
    openRoleDlg(row) {
      this.roleDlg = { show: true, saving: false, form: row ? { Id: row.Id, Name: row.Name, Remark: row.Remark || '' } : { Id: null, Name: '', Remark: '' } };
    },
    async submitRole() {
      const f = this.roleDlg.form;
      if (!f.Name || !f.Name.trim()) return ElementPlus.ElMessage.warning('请填写角色名');
      this.roleDlg.saving = true;
      try {
        const r = await this.apiFetch(f.Id ? `/api/hr-roles/${f.Id}` : '/api/hr-roles', { method: f.Id ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(f.Id ? '已保存' : '角色已创建');
          this.roleDlg.show = false;
          this.loadHrRoles();
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.roleDlg.saving = false;
    },
    delRole(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除角色「${row.Name}」吗？`, '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/hr-roles/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadHrRoles(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    openRoleMembers(role) {
      if (!this.employees.length) this.loadEmployees();
      this.roleMemDlg = { show: true, saving: false, role, kw: '', sel: (role.members || []).map(m => m.Id) };
    },
    async submitRoleMembers() {
      const d = this.roleMemDlg;
      if (!d.sel.length) return ElementPlus.ElMessage.warning('请至少勾选一名员工');
      d.saving = true;
      try {
        const r = await this.apiFetch(`/api/hr-roles/${d.role.Id}/members`, { method: 'POST', body: JSON.stringify({ Ids: d.sel }) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(`已为「${d.role.Name}」设置 ${d.sel.length} 名成员`);
          d.show = false;
          this.loadHrRoles();
          this.loadDrivers();
          if (this.employees.length) this.loadEmployees();
        } else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      d.saving = false;
    },
    async removeRoleMember(role, m) {
      try {
        const r = await this.apiFetch(`/api/hr-roles/${role.Id}/members/${m.Id}`, { method: 'DELETE' });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success(`已将 ${m.Name} 移出「${role.Name}」`); this.loadHrRoles(); this.loadDrivers(); }
        else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
    },
    openEmp(row) {
      if (!this.dorms.length) this.loadDorms();
      if (!this.accounts.length) this.loadAccounts();
      if (!this.hrRoles.length) this.loadHrRoles();
      this.acctForm = {
        Username: row && row.Name ? pinyinPro.pinyin(row.Name, { pattern: 'first', toneType: 'none', type: 'array' }).join('').toLowerCase().replace(/[^a-z]/g, '') : '',
        Password: row && row.IdCard && /\d{6}/.test(row.IdCard) ? row.IdCard.replace(/\s/g, '').slice(-6) : '',
        Role: '操作员'
      };
      this._empOldDorm = row ? (row.DormRoom || '') : '';
      this.empDlg.form = row ? { Id: row.Id, Name: row.Name, Gender: row.Gender || '男', Dept: row.Dept, Position: row.Position || '', Phone: row.Phone || '', HireDate: row.HireDate || '', Remark: row.Remark || '',
                                 IdCard: row.IdCard || '', NativePlace: row.NativePlace || '', Birthday: row.Birthday || '', MaritalStatus: row.MaritalStatus || '未婚', Education: row.Education || '',
                                 EmergencyContact: row.EmergencyContact || '', EmergencyPhone: row.EmergencyPhone || '', BankAccount: row.BankAccount || '', DormRoom: row.DormRoom || '', EmployeeNo: row.EmployeeNo || '', BasePay: Number(row.BasePay) || 0,
                                 RoleId: row.RoleId || null }
                             : { Id: null, Name: '', Gender: '男', Dept: '', Position: '', Phone: '', HireDate: new Date().toISOString().slice(0, 10), Remark: '', IdCard: '', NativePlace: '', Birthday: '', MaritalStatus: '未婚', Education: '', EmergencyContact: '', EmergencyPhone: '', BankAccount: '', DormRoom: '', EmployeeNo: '', BasePay: 0, RoleId: null };
      this._hrBack = this.hrView;
      this.hrView = 'edit';
    },
    goHrBack() { this.hrView = this._hrBack || 'main'; },
    workYears(d) {
      if (!d) return '—';
      const t = new Date(d), n = new Date();
      const y = n.getFullYear() - t.getFullYear();
      const m = n.getMonth() - t.getMonth();
      const total = y * 12 + m;
      if (total <= 0) return '不足1月';
      const yy = Math.floor(total / 12), mm = total % 12;
      return yy > 0 ? `${yy}年${mm > 0 ? mm + '月' : ''}` : `${mm}月`;
    },
    idCardParse() {
      const v = (this.empDlg.form.IdCard || '').trim();
      if (!/^\d{17}[\dXx]$/.test(v)) return;
      const b = v.slice(6, 14);
      const d = b.slice(0, 4) + '-' + b.slice(4, 6) + '-' + b.slice(6, 8);
      const y = Number(v.slice(6, 10)), m = Number(v.slice(10, 12)), day = Number(v.slice(12, 14));
      const dt = new Date(d);
      if (dt.getFullYear() === y && dt.getMonth() + 1 === m && dt.getDate() === day) {
        this.empDlg.form.Birthday = d;
        this.empDlg.form.Gender = Number(v[16]) % 2 === 1 ? '男' : '女';
        ElementPlus.ElMessage.success('已自动带出出生日期与性别');
      }
    },
    staffByDept(dept) {
      const list = this.employees.filter(e => e.Status === '在职' && e.Dept === dept);
      return list.length ? list : this.employees.filter(e => e.Status === '在职');
    },
    async loadAccounts() {
      try {
        const r = await this.apiFetch('/api/accounts');
        const j = await r.json();
        if (j.ok) this.accounts = j.data || [];
      } catch (e) {}
    },
    async openAcct() {
      const f = this.acctForm;
      if (!/^[a-zA-Z0-9_]{2,20}$/.test(f.Username)) return ElementPlus.ElMessage.warning('用户名须为 2-20 位字母 / 数字 / 下划线');
      if (!f.Password || f.Password.length < 6) return ElementPlus.ElMessage.warning('初始密码至少 6 位');
      this.acctSaving = true;
      try {
        const r = await this.apiFetch('/api/accounts', { method: 'POST', body: JSON.stringify({ EmployeeId: this.empDlg.form.Id, Username: f.Username, Password: f.Password, Role: f.Role }) });
        const j = await r.json();
        if (j.ok) {
          ElementPlus.ElMessage.success(`账号「${f.Username}」已开通`);
          this.acctForm = { Username: '', Password: '', Role: '操作员' };
          this.loadAccounts();
        } else ElementPlus.ElMessage.error(j.message || '开通失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.acctSaving = false;
    },
    resetAcct(a) {
      ElementPlus.ElMessageBox.prompt(`为账号「${a.Username}」设置新密码（至少 6 位）`, '重置密码', { inputType: 'password', inputPattern: /^.{6,}$/, inputErrorMessage: '密码至少 6 位', confirmButtonText: '确认重置' })
        .then(async ({ value }) => {
          try {
            const r = await this.apiFetch(`/api/accounts/${a.Id}`, { method: 'PUT', body: JSON.stringify({ Password: value }) });
            const j = await r.json();
            if (j.ok) ElementPlus.ElMessage.success('密码已重置');
            else ElementPlus.ElMessage.error(j.message || '操作失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    toggleAcct(a) {
      const to = a.Status === '启用' ? '停用' : '启用';
      ElementPlus.ElMessageBox.confirm(
        `确定${to}账号「${a.Username}」吗？` + (to === '停用' ? '停用后该员工将无法登录 ERP。' : ''), '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/accounts/${a.Id}`, { method: 'PUT', body: JSON.stringify({ Status: to }) });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success(`已${to}`); this.loadAccounts(); }
            else ElementPlus.ElMessage.error(j.message || '操作失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    async submitEmp() {
      const f = this.empDlg.form;
      if (!f.Name || !f.Name.trim()) return ElementPlus.ElMessage.warning('请填写姓名');
      if (!f.Dept) return ElementPlus.ElMessage.warning('请选择部门');
      this.empDlg.saving = true;
      try {
        const url = f.Id ? `/api/employees/${f.Id}` : '/api/employees';
        const r = await this.apiFetch(url, { method: f.Id ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) {
          // 宿舍变化走专用接口（带满员校验）
          if ((f.DormRoom || '') !== (this._empOldDorm || '')) {
            try {
              const rd = await this.apiFetch(`/api/employees/${j.data.Id}/dorm`, { method: 'PUT', body: JSON.stringify({ RoomNo: f.DormRoom || '' }) });
              const jd = await rd.json();
              if (!jd.ok) ElementPlus.ElMessage.warning('宿舍分配失败：' + (jd.message || ''));
            } catch (e) {}
          }
          ElementPlus.ElMessage.success(f.Id ? '已保存' : '已新增员工');
          this.hrView = this._hrBack || 'main';
          this.loadEmployees();
          if ((f.DormRoom || '') !== (this._empOldDorm || '')) this.loadDorms();
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.empDlg.saving = false;
    },
    empLeave(row) {
      const to = row.Status === '在职' ? '离职' : '在职';
      ElementPlus.ElMessageBox.confirm(
        `确定将「${row.Name}」标记为${to}吗？`, '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/employees/${row.Id}/status`, { method: 'PUT', body: JSON.stringify({ Status: to }) });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success(`已${to}`); this.loadEmployees(); }
            else ElementPlus.ElMessage.error(j.message || '操作失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    empDel(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除员工「${row.Name}」的档案吗？删除后不可恢复。`, '警告', { type: 'error' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/employees/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadEmployees(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    displayStatus(status) {
      return status === '已排卡' ? '已锁白胚' : status;
    },
    empById(id) { return this.employees.find(e => e.Id === id); },
    orgDeptChecked(d) { return d.children.length > 0 && d.children.every(p => this.orgPick.sel.includes(p.emp.Id)); },
    orgDeptIndeterminate(d) {
      const n = d.children.filter(p => this.orgPick.sel.includes(p.emp.Id)).length;
      return n > 0 && n < d.children.length;
    },
    toggleOrgDept(d, v) {
      const ids = d.children.map(p => p.emp.Id);
      const all = this.orgDeptChecked(d);
      const on = v !== undefined ? v : !all;
      if (on) this.orgPick.sel = [...new Set([...this.orgPick.sel, ...ids])];
      else this.orgPick.sel = this.orgPick.sel.filter(id => !ids.includes(id));
    },
    toggleOrgEmp(id) {
      this.orgPick.sel = this.orgPick.sel.includes(id)
        ? this.orgPick.sel.filter(x => x !== id)
        : [...this.orgPick.sel, id];
    },
    empGroupName(emp) {
      if (!emp.GroupId) return '默认规则';
      const g = this.ag.list.find(x => x.Id === emp.GroupId);
      return g ? g.Name : '默认规则';
    },
  },
};
