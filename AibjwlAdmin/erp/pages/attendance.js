// 智染云 ERP · 业务页面模块：考勤（打卡 / 考勤组 / 请假）
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['attendance'] = {
  data() {
    return {
      att: { month: new Date().toISOString().slice(0, 7), dept: '', emps: [], recs: {}, workStart: '08:30', workEnd: '17:30', groups: [], loading: false },
      attDlg: { show: false, saving: false, form: {} },
      leaveDlg: { show: false, saving: false, form: {} },
      ag: { list: [], unassigned: 0, loading: false },
      agDlg: { show: false, saving: false, form: {}, pendingIds: [] },
      orgPick: { show: false, saving: false, mode: 'save', group: null, sel: [], kw: '', expanded: {} },
      leaves: [],
      ruleDlg: { show: false, saving: false, workStart: '08:30', workEnd: '17:30' },
    };
  },
  computed: {
    attDays() {
      const [y, m] = (this.att.month || '').split('-').map(Number);
      return new Date(y, m, 0).getDate();
    },
    orgAllChecked() {
      const total = this.orgTree[0].count;
      return total > 0 && this.orgPick.sel.length >= total;
    },
    orgAllIndeterminate() {
      const total = this.orgTree[0].count;
      return this.orgPick.sel.length > 0 && this.orgPick.sel.length < total;
    },
    orgPickSearch() {
      const kw = this.orgPick.kw.trim().toLowerCase();
      const out = [];
      this.orgTree[0].children.forEach(d => d.children.forEach(p => {
        if ([p.label, d.label, p.emp.Position].join(',').toLowerCase().includes(kw))
          out.push({ ...p, deptPath: d.label });
      }));
      return out;
    },
    attToday() {
      const d = this.localDate();
      const emps = this.att.emps.filter(e => e.Status === '在职');
      let clocked = 0, late = 0, early = 0, leave = 0, none = 0, due = 0;
      emps.forEach(e => {
        const r = this.att.recs[e.Id + '|' + d];
        if (r && r.Status === '请假') { leave++; return; }
        if (r && r.Status === '休息') return;
        due++;
        if (r && r.ClockIn) { clocked++; if (r.Status === '迟到') late++; if (r.Status === '早退') early++; }
        else none++;
      });
      return { clocked, due, late, early, leave, none, total: emps.length, date: d };
    },
    attNo() { return [...new Set(this.att.emps.filter(e => e.EmployeeNo).map(e => e.EmployeeNo))]; },
    orgTree() {
      const active = this.employees.filter(e => e.Status === '在职');
      const rank = e => /厂长|总经理|董事长/.test(e.Position || '') ? -1 : /主管|经理|班长|组长/.test(e.Position || '') ? 0 : 1;
      const depts = this.deptList.map(dept => {
        const members = active.filter(e => e.Dept === dept)
          .sort((a, b) => rank(a) - rank(b) || String(a.HireDate || '').localeCompare(String(b.HireDate || '')));
        return { id: 'd-' + dept, label: dept, type: 'dept', count: members.length,
          children: members.map(m => ({ id: 'p-' + m.Id, label: m.Name, type: 'person', emp: m })) };
      });
      return [{ id: 'company', label: (this.syscfg.company || '智染云科技') + ' · ' + (this.syscfg.factory || '染色一厂'), type: 'company', count: active.length, children: depts }];
    },
  },
  methods: {
    openAttendance() {
      this._hrBack = 'main';
      this.page = 'hr';
      this.att.month = this.localDate().slice(0, 7);
      this.hrView = 'attend';
      this.loadAttendance();
      if (!this.leaves.length) this.loadLeaves();
    },
    async loadAttendance() {
      this.att.loading = true;
      try {
        const r = await this.apiFetch('/api/attendance?month=' + this.att.month);
        const j = await r.json();
        if (j.ok) { this.att.emps = j.data.emps; this.att.recs = j.data.recs; this.att.workStart = j.data.workStart; this.att.workEnd = j.data.workEnd; this.att.groups = j.data.groups || []; }
      } catch (e) {}
      this.att.loading = false;
    },
    async loadLeaves() {
      try {
        const r = await this.apiFetch('/api/leaves');
        const j = await r.json();
        if (j.ok) this.leaves = j.data || [];
      } catch (e) {}
    },
    attRec(empId, date) { return this.att.recs[empId + '|' + date] || null; },
    attMark(empId, date) {
      const r = this.attRec(empId, date);
      if (!r) return '';
      const map = { '正常': '√', '迟到': '迟', '早退': '退', '缺勤': '缺', '请假': '假', '休息': '休' };
      return map[r.Status] || '';
    },
    attMarkColor(s) {
      return { '正常': '#16a34a', '迟到': '#ea580c', '早退': '#ea580c', '缺勤': '#dc2626', '请假': getComputedStyle(document.body).getPropertyValue('--primary').trim() || '#087f7b', '休息': '#94a3b8' }[s] || '#cbd5e1';
    },
    attStat(empId) {
      let ok = 0, late = 0, leave = 0, miss = 0;
      for (let i = 1; i <= this.attDays; i++) {
        const r = this.attRec(empId, this.att.month + '-' + String(i).padStart(2, '0'));
        if (!r) continue;
        if (['正常', '迟到', '早退'].includes(r.Status)) ok++;
        if (r.Status === '迟到') late++;
        if (r.Status === '请假') leave++;
        if (r.Status === '缺勤') miss++;
      }
      return { ok, late, leave, miss };
    },
    attCellClick(emp, date) {
      const r = this.attRec(emp.Id, date) || {};
      this.attDlg.form = { EmployeeId: emp.Id, Name: emp.Name, Date: date, ClockIn: r.ClockIn || '', ClockOut: r.ClockOut || '', Status: r.Status || '正常', Note: r.Note || '' };
      this.attDlg.show = true;
    },
    async submitAtt() {
      const f = this.attDlg.form;
      this.attDlg.saving = true;
      try {
        const r = await this.apiFetch('/api/attendance', { method: 'POST', body: JSON.stringify({ EmployeeId: f.EmployeeId, Date: f.Date, ClockIn: f.ClockIn, ClockOut: f.ClockOut, Status: f.Status, Note: f.Note }) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success('考勤已登记'); this.attDlg.show = false; this.loadAttendance(); }
        else ElementPlus.ElMessage.error(j.message || '登记失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.attDlg.saving = false;
    },
    openLeave() {
      this.leaveDlg = { show: true, saving: false, form: { EmployeeId: null, Type: '事假', Range: [this.localDate(), this.localDate()], Reason: '' } };
    },
    async submitLeave() {
      const f = this.leaveDlg.form;
      if (!f.EmployeeId) return ElementPlus.ElMessage.warning('请选择员工');
      if (!f.Range || f.Range.length !== 2) return ElementPlus.ElMessage.warning('请选择请假起止日期');
      this.leaveDlg.saving = true;
      try {
        const r = await this.apiFetch('/api/leaves', { method: 'POST', body: JSON.stringify({ EmployeeId: f.EmployeeId, Type: f.Type, StartDate: f.Range[0], EndDate: f.Range[1], Reason: f.Reason }) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success('请假已登记'); this.leaveDlg.show = false; this.loadLeaves(); this.loadAttendance(); }
        else ElementPlus.ElMessage.error(j.message || '登记失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.leaveDlg.saving = false;
    },
    async delLeave(row) {
      ElementPlus.ElMessageBox.confirm(`删除「${row.Name}」的${row.Type}请假单（${row.StartDate} ~ ${row.EndDate}）？对应考勤记录将一并清除。`, '提示', { type: 'warning' })
        .then(async () => {
          const r = await this.apiFetch('/api/leaves/' + row.Id, { method: 'DELETE' });
          const j = await r.json();
          if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadLeaves(); this.loadAttendance(); }
          else ElementPlus.ElMessage.error(j.message || '删除失败');
        }).catch(() => {});
    },
    async saveAttRule() {
      const r = this.ruleDlg;
      if (!r.workStart || !r.workEnd) return ElementPlus.ElMessage.warning('请选择上下班时间');
      if (r.workStart >= r.workEnd) return ElementPlus.ElMessage.warning('上班时间须早于下班时间');
      r.saving = true;
      try {
        const resp = await this.apiFetch('/api/sysconfig', { method: 'PUT', body: JSON.stringify({ workStart: r.workStart, workEnd: r.workEnd }) });
        const j = await resp.json();
        if (j.ok) {
          ElementPlus.ElMessage.success('考勤规则已保存');
          this.syscfg.workStart = r.workStart; this.syscfg.workEnd = r.workEnd;
          r.show = false;
          this.loadAttendance();
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      r.saving = false;
    },
    openAttGroups() {
      this.page = 'hr'; this.hrView = 'attgroup';
      this.loadAttGroups();
      if (!this.employees.length) this.loadEmployees();
    },
    async loadAttGroups() {
      this.ag.loading = true;
      try {
        const r = await this.apiFetch('/api/att-groups');
        const j = await r.json();
        if (j.ok) { this.ag.list = j.data || []; this.ag.unassigned = j.unassigned || 0; }
        else ElementPlus.ElMessage.error(j.message || '加载失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.ag.loading = false;
    },
    agDays(d) {
      return String(d || '').split(',').filter(Boolean).map(x => ['周一', '周二', '周三', '周四', '周五', '周六', '周日'][Number(x) - 1]).filter(Boolean).join('、') || '—';
    },
    openAgDlg(row) {
      this.agDlg.editing = !!row;
      const days = row ? String(row.WorkDays || '').split(',').filter(Boolean) : ['1', '2', '3', '4', '5'];
      this.agDlg.form = row
        ? { Id: row.Id, Name: row.Name, WorkStart: row.WorkStart, WorkEnd: row.WorkEnd, WorkDays: days, Remark: row.Remark || '' }
        : { Id: null, Name: '', WorkStart: '08:30', WorkEnd: '17:30', WorkDays: days, Remark: '' };
      this.agDlg.pendingIds = row
        ? this.employees.filter(e => e.Status === '在职' && e.GroupId === row.Id).map(e => e.Id)
        : [];
      this.agDlg.show = true;
    },
    async submitAg() {
      const f = this.agDlg.form;
      if (!f.Name || !String(f.Name).trim()) return ElementPlus.ElMessage.warning('请填写组名');
      if (!f.WorkDays.length) return ElementPlus.ElMessage.warning('请至少选择一个工作日');
      this.agDlg.saving = true;
      try {
        const body = { ...f, WorkDays: f.WorkDays.join(',') };
        const url = this.agDlg.editing ? `/api/att-groups/${f.Id}` : '/api/att-groups';
        const r = await this.apiFetch(url, { method: this.agDlg.editing ? 'PUT' : 'POST', body: JSON.stringify(body) });
        const j = await r.json();
        if (j.ok) {
          // 编入在选人弹窗中勾选的成员
          let assigned = 0;
          const ids = (this.agDlg.pendingIds || []).filter(id => {
            const e = this.empById(id);
            return e && e.Status === '在职';
          });
          if (ids.length) {
            const ar = await this.apiFetch('/api/att-groups/assign', { method: 'POST', body: JSON.stringify({ GroupId: j.data.Id, EmployeeIds: ids }) });
            const aj = await ar.json();
            if (aj.ok) assigned = aj.updated;
          }
          ElementPlus.ElMessage.success(
            (this.agDlg.editing ? '考勤组已更新' : '考勤组已创建') +
            (assigned ? ` · 已编入 ${assigned} 名员工按本组班次执行` : ''));
          this.agDlg.show = false;
          this.loadAttGroups();
        } else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.agDlg.saving = false;
    },
    delAg(row) {
      ElementPlus.ElMessageBox.confirm(
        `确定删除考勤组「${row.Name}」吗？组内需无成员才可删除；删除后该组员工无法再按组班次打卡。`,
        '删除确认', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/att-groups/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadAttGroups(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    openAgMembers(g) {
      this.orgPick.mode = 'save';
      this.orgPick.group = g;
      this.orgPick.sel = this.employees.filter(e => e.Status === '在职' && e.GroupId === g.Id).map(e => e.Id);
      this.orgPick.kw = '';
      this.orgPick.expanded = {};
      this.orgPick.show = true;
    },
    openOrgPickForDlg() {
      this.orgPick.mode = 'pending';
      this.orgPick.group = null;
      this.orgPick.sel = (this.agDlg.pendingIds || []).slice();
      this.orgPick.kw = '';
      this.orgPick.expanded = {};
      this.orgPick.show = true;
    },
    toggleOrgAll(v) {
      const total = this.orgTree[0].count;
      if (v && this.orgPick.sel.length < total) {
        const ids = [];
        this.orgTree[0].children.forEach(d => d.children.forEach(p => ids.push(p.emp.Id)));
        this.orgPick.sel = ids;
      } else if (!v && this.orgPick.sel.length >= total) this.orgPick.sel = [];
    },
    async confirmOrgPick() {
      if (this.orgPick.mode === 'pending') {
        this.agDlg.pendingIds = this.orgPick.sel.slice();
        this.orgPick.show = false;
        return;
      }
      const g = this.orgPick.group;
      if (!g) return;
      const original = this.employees.filter(e => e.Status === '在职' && e.GroupId === g.Id).map(e => e.Id);
      const sel = this.orgPick.sel;
      const toAdd = sel.filter(id => !original.includes(id));
      const toRemove = original.filter(id => !sel.includes(id));
      if (!toAdd.length && !toRemove.length) { this.orgPick.show = false; return; }
      this.orgPick.saving = true;
      try {
        if (toAdd.length) await this.apiFetch('/api/att-groups/assign', { method: 'POST', body: JSON.stringify({ GroupId: g.Id, EmployeeIds: toAdd }) });
        if (toRemove.length) await this.apiFetch('/api/att-groups/assign', { method: 'POST', body: JSON.stringify({ GroupId: 0, EmployeeIds: toRemove }) });
        ElementPlus.ElMessage.success(`已保存：加入 ${toAdd.length} 人，移出 ${toRemove.length} 人`);
        this.orgPick.show = false;
        this.loadAttGroups();
        this.loadEmployees();
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.orgPick.saving = false;
    },
    attGroupOf(gid) {
      if (!gid) return null;
      return (this.att.groups || []).find(g => g.Id === gid) || null;
    },
  },
};
