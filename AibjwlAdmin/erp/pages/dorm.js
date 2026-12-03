// 智染云 ERP · 业务页面模块：宿舍后勤
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['dorm'] = {
  data() {
    return {
      dormShow: false, dorms: [], dormDlg: { show: false, saving: false, form: {} }, dormTab: 'rooms',
      dormBuildings: [], bldDlg: { show: false, saving: false, form: {} },
      contracts: [], contractDlg: { show: false, saving: false, form: {} },
      dormMoveDlg: { show: false, saving: false, title: '', mode: 'in', roomNo: '', empName: '', contract: false, cStart: '', cMonths: 12, cDeposit: 200, cRent: 0 },
      handoverShow: false, handovers: [], handoverDlg: { show: false, saving: false, form: {} },
    };
  },
  computed: {
    dormStats() {
      const total = this.dorms.length;
      const occ = this.dorms.reduce((s, d) => s + Number(d.Occupied || 0), 0);
      const cap = this.dorms.reduce((s, d) => s + Number(d.Capacity || 0), 0);
      const full = this.dorms.filter(d => Number(d.Occupied || 0) >= Number(d.Capacity || 0)).length;
      return { total, occ, free: cap - occ, full, rate: cap ? Math.round(occ / cap * 100) : 0 };
    },
    dormsByBuilding() {
      const map = {};
      this.dorms.forEach(d => { (map[d.Building] = map[d.Building] || []).push(d); });
      return Object.keys(map).map(b => {
        const rooms = map[b];
        const occ = rooms.reduce((s, d) => s + Number(d.Occupied || 0), 0);
        const cap = rooms.reduce((s, d) => s + Number(d.Capacity || 0), 0);
        return { building: b, rooms, occ, cap, rate: cap ? Math.round(occ / cap * 100) : 0 };
      });
    },
    dormMoveCandidates() {
      if (!this.dormMoveDlg.roomNo) return this.employees.filter(e => e.Status === '在职');
      if (this.dormMoveDlg.mode === 'in')
        return this.employees.filter(e => e.Status === '在职' && (!e.DormRoom || e.DormRoom !== this.dormMoveDlg.roomNo));
      return this.employees.filter(e => e.Status === '在职' && e.DormRoom === this.dormMoveDlg.roomNo);
    },
  },
  methods: {
    bldRate(b) {
      return b.Capacity ? Math.round((b.StaffCount || 0) / b.Capacity * 100) : 0;
    },
    renewContract(row) {
      ElementPlus.ElMessageBox.confirm(`为「${row.EmpName}」续签住宿合同？\n新入住日期设为今天，期限 12 个月，原合同标记为已退宿。`, '续签确认', { type: 'warning' })
        .then(async () => {
          const today = new Date().toISOString().slice(0, 10);
          try {
            await this.apiFetch(`/api/dorm-contracts/${row.Id}`, { method: 'PUT', body: JSON.stringify({ ...row, Status: '已退宿', CheckoutDate: today }) });
            const r = await this.apiFetch('/api/dorm-contracts', { method: 'POST', body: JSON.stringify({ EmpName: row.EmpName, RoomNo: row.RoomNo, StartDate: today, Months: 12, Deposit: row.Deposit, Rent: row.Rent, Status: '生效', Remark: (row.Remark || '') + ' · 续签' }) });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已续签 12 个月'); this.loadContracts(); }
            else ElementPlus.ElMessage.error(j.message || '续签失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    async loadDormAll() {
      this.loadDorms();
      this.loadBuildings();
      this.loadContracts();
    },
    async loadDorms() {
      try {
        const r = await this.apiFetch('/api/dorms');
        const j = await r.json();
        if (j.ok) this.dorms = j.data || [];
      } catch (e) {}
    },
    async loadBuildings() {
      try {
        const r = await this.apiFetch('/api/dorm-buildings');
        const j = await r.json();
        if (j.ok) this.dormBuildings = j.data || [];
      } catch (e) {}
    },
    async loadContracts() {
      try {
        const r = await this.apiFetch('/api/dorm-contracts');
        const j = await r.json();
        if (j.ok) this.contracts = j.data || [];
      } catch (e) {}
    },
    openDorm(row) {
      this.dormDlg.form = row ? { Id: row.Id, RoomNo: row.RoomNo, Building: row.Building, Floor: Number(row.Floor) || 1, Capacity: Number(row.Capacity) || 6, Remark: row.Remark || '' }
                              : { Id: null, RoomNo: '', Building: '', Floor: 1, Capacity: 6, Remark: '' };
      this.dormDlg.show = true;
    },
    async submitDorm() {
      const f = this.dormDlg.form;
      if (!f.RoomNo || !f.RoomNo.trim()) return ElementPlus.ElMessage.warning('请填写房间号');
      if (!f.Building || !f.Building.trim()) return ElementPlus.ElMessage.warning('请填写楼栋');
      this.dormDlg.saving = true;
      try {
        const r = await this.apiFetch(f.Id ? `/api/dorms/${f.Id}` : '/api/dorms', { method: f.Id ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success(f.Id ? '已保存' : '已新增房间'); this.dormDlg.show = false; this.loadDorms(); }
        else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.dormDlg.saving = false;
    },
    removeDorm(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除房间「${row.RoomNo}」吗？（有入住人时需先退宿）`, '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/dorms/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadDorms(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    openBuilding(row) {
      this.bldDlg.form = row ? { Id: row.Id, Name: row.Name, Address: row.Address || '', Floors: Number(row.Floors) || 4, Gender: row.Gender || '混合', Manager: row.Manager || '', Remark: row.Remark || '' }
                              : { Id: null, Name: '', Address: '', Floors: 4, Gender: '混合', Manager: '', Remark: '' };
      this.bldDlg.show = true;
    },
    async submitBuilding() {
      const f = this.bldDlg.form;
      if (!f.Name || !f.Name.trim()) return ElementPlus.ElMessage.warning('请填写楼栋名');
      this.bldDlg.saving = true;
      try {
        const r = await this.apiFetch(f.Id ? `/api/dorm-buildings/${f.Id}` : '/api/dorm-buildings', { method: f.Id ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success(f.Id ? '已保存' : '已新增楼栋'); this.bldDlg.show = false; this.loadBuildings(); this.loadDorms(); }
        else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.bldDlg.saving = false;
    },
    removeBuilding(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除楼栋「${row.Name}」吗？（下有房间时不可删除）`, '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/dorm-buildings/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadBuildings(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    openContract(row) {
      this.contractDlg.form = row ? { Id: row.Id, EmpName: row.EmpName, RoomNo: row.RoomNo, StartDate: row.StartDate, Months: Number(row.Months) || 12, Deposit: Number(row.Deposit) || 0, Rent: Number(row.Rent) || 0, Status: row.Status, CheckoutDate: row.CheckoutDate || '', Remark: row.Remark || '' }
                                  : { Id: null, EmpName: '', RoomNo: '', StartDate: new Date().toISOString().slice(0, 10), Months: 12, Deposit: 200, Rent: 0, Status: '生效', CheckoutDate: '', Remark: '' };
      this.contractDlg.show = true;
    },
    async submitContract() {
      const f = this.contractDlg.form;
      if (!f.EmpName) return ElementPlus.ElMessage.warning('请选择员工');
      if (!f.RoomNo) return ElementPlus.ElMessage.warning('请选择房间');
      if (!f.StartDate) return ElementPlus.ElMessage.warning('请选择入住日期');
      this.contractDlg.saving = true;
      try {
        const r = await this.apiFetch(f.Id ? `/api/dorm-contracts/${f.Id}` : '/api/dorm-contracts', { method: f.Id ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success(f.Id ? '已保存' : '已新增合同'); this.contractDlg.show = false; this.loadContracts(); }
        else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.contractDlg.saving = false;
    },
    removeContract(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除「${row.EmpName}」的住宿合同吗？`, '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/dorm-contracts/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadContracts(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
    openCheckin(d) {
      this.dormMoveDlg = { show: true, saving: false, title: '办理入住 → ' + d.RoomNo, mode: 'in', roomNo: d.RoomNo, empName: '',
                           contract: true, cStart: new Date().toISOString().slice(0, 10), cMonths: 12, cDeposit: 200, cRent: 0 };
    },
    openCheckout(d) {
      this.dormMoveDlg = { show: true, saving: false, title: '办理退宿 ← ' + d.RoomNo, mode: 'out', roomNo: d.RoomNo, empName: '' };
    },
    async submitDormMove() {
      if (!this.dormMoveDlg.empName) return ElementPlus.ElMessage.warning('请选择员工');
      const emp = this.employees.find(e => e.Name === this.dormMoveDlg.empName);
      if (!emp) return ElementPlus.ElMessage.warning('员工不存在');
      const dm = this.dormMoveDlg;
      const roomNo = dm.mode === 'in' ? dm.roomNo : '';
      if (dm.mode === 'in' && dm.contract && !dm.cStart) return ElementPlus.ElMessage.warning('请选择合同入住日期');
      dm.saving = true;
      try {
        const r = await this.apiFetch(`/api/employees/${emp.Id}/dorm`, { method: 'PUT', body: JSON.stringify({ RoomNo: roomNo }) });
        const j = await r.json();
        if (j.ok) {
          emp.DormRoom = roomNo || '';
          let extra = '';
          if (dm.mode === 'in' && dm.contract) {
            const rc = await this.apiFetch('/api/dorm-contracts', { method: 'POST', body: JSON.stringify({
              EmpName: emp.Name, RoomNo: dm.roomNo, StartDate: dm.cStart, Months: dm.cMonths,
              Deposit: dm.cDeposit, Rent: dm.cRent, Status: '生效', Remark: '入住登记时签订',
            }) });
            const jc = await rc.json();
            extra = jc.ok ? '，合同已签订' : '（合同创建失败）';
          }
          ElementPlus.ElMessage.success(roomNo ? `已安排入住 ${roomNo}${extra}` : '退宿成功');
          dm.show = false;
          this.loadDorms();
          if (dm.mode === 'in' && dm.contract) this.loadContracts();
        } else ElementPlus.ElMessage.error(j.message || '操作失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      dm.saving = false;
    },
    async loadHandovers() {
      try {
        const r = await this.apiFetch('/api/handovers');
        const j = await r.json();
        if (j.ok) this.handovers = j.data || [];
      } catch (e) {}
    },
    openHandover(row) {
      this.handoverDlg.form = row ? { Id: row.Id, EmpName: row.EmpName, Dept: row.Dept || '', Position: row.Position || '', HandoverItems: row.HandoverItems || '', Receiver: row.Receiver || '', PlanDate: row.PlanDate || '', Status: row.Status || '待交接', Remark: row.Remark || '' }
                                  : { Id: null, EmpName: '', Dept: '', Position: '', HandoverItems: '', Receiver: '', PlanDate: new Date().toISOString().slice(0, 10), Status: '待交接', Remark: '' };
      this.handoverDlg.show = true;
    },
    onHandoverEmp(name) {
      const e = this.employees.find(x => x.Name === name);
      if (e) { this.handoverDlg.form.Dept = e.Dept; this.handoverDlg.form.Position = e.Position; }
    },
    async submitHandover() {
      const f = this.handoverDlg.form;
      if (!f.EmpName || !f.EmpName.trim()) return ElementPlus.ElMessage.warning('请选择员工');
      if (!f.HandoverItems || !f.HandoverItems.trim()) return ElementPlus.ElMessage.warning('请填写交接内容');
      this.handoverDlg.saving = true;
      try {
        const r = await this.apiFetch(f.Id ? `/api/handovers/${f.Id}` : '/api/handovers', { method: f.Id ? 'PUT' : 'POST', body: JSON.stringify(f) });
        const j = await r.json();
        if (j.ok) { ElementPlus.ElMessage.success(f.Id ? '已保存' : '已登记'); this.handoverDlg.show = false; this.loadHandovers(); }
        else ElementPlus.ElMessage.error(j.message || '保存失败');
      } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
      this.handoverDlg.saving = false;
    },
    removeHandover(row) {
      ElementPlus.ElMessageBox.confirm(`确定删除「${row.EmpName}」的交接记录吗？`, '提示', { type: 'warning' })
        .then(async () => {
          try {
            const r = await this.apiFetch(`/api/handovers/${row.Id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) { ElementPlus.ElMessage.success('已删除'); this.loadHandovers(); }
            else ElementPlus.ElMessage.error(j.message || '删除失败');
          } catch (e) { ElementPlus.ElMessage.error('无法连接服务器'); }
        }).catch(() => {});
    },
  },
};
