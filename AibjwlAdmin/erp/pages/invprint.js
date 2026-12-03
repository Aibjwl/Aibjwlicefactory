// 智染云 ERP · 业务页面模块：出入库业务单打印
// 由原 erp-app.js 单组件拆分而来（Vue mixin），由 erp-app.js 统一合并；成员名全局唯一。
window.ERP_MIXINS = window.ERP_MIXINS || {};
window.ERP_MIXINS['invprint'] = {
  data() {
    return {
      invPrint: (function () {
        const defaultElements = [
          { id:'inv_company', type:'text', x:5, y:2, w:90, h:4, content:'{{公司}}', fontSize:16, bold:true, align:'center' },
          { id:'inv_title', type:'text', x:5, y:7, w:90, h:7, content:'{{单据标题}}', fontSize:24, bold:true, align:'center' },
          { id:'inv_meta', type:'text', x:5, y:15, w:90, h:4, content:'单据编号：{{单号}}    业务日期：{{日期}}', fontSize:10, bold:false, align:'center' },
          { id:'inv_info', type:'invInfo', x:4, y:21, w:92, h:24, fontSize:10, bold:false, align:'left' },
          { id:'inv_items', type:'invItems', x:4, y:47, w:92, h:17, fontSize:10, bold:false, align:'left' },
          { id:'inv_remark', type:'invRemark', x:4, y:66, w:92, h:12, fontSize:10, bold:false, align:'left' },
          { id:'inv_signs', type:'invSignatures', x:4, y:81, w:92, h:7, fontSize:10, bold:false, align:'left' },
          { id:'inv_footer', type:'text', x:4, y:91, w:92, h:3, content:'本单由系统根据批次业务自动生成，打印后请签字确认', fontSize:8, bold:false, align:'center' },
        ];
        const defaults = {
          layoutVersion:1, orientation:'half', paperWidthMm:241, paperHeightMm:140, elements:defaultElements,
        };
        const cfg = Object.assign({}, defaults, { elements:defaultElements.map(e => Object.assign({}, e)) });
        return {
          show:false, contentShow:false, templateShow:false, printing:false, source:null, form:{}, title:'', company:'',
          cfg, defaults, scale:.62, printers:[], printerName:'', printerLoading:false, detectedPaper:null,
          selectedElementId:'', showGuides:false, guideX:0, guideY:0,
        };
      })(),
      invFieldOptions: [
        { label:'公司', token:'{{公司}}' }, { label:'单据标题', token:'{{单据标题}}' },
        { label:'单据类型', token:'{{单据类型}}' }, { label:'单号', token:'{{单号}}' },
        { label:'日期', token:'{{日期}}' }, { label:'客户', token:'{{客户}}' },
        { label:'批次号', token:'{{批次号}}' }, { label:'缸号', token:'{{缸号}}' },
        { label:'布种', token:'{{布种}}' }, { label:'颜色', token:'{{颜色}}' },
        { label:'等级', token:'{{等级}}' }, { label:'仓库', token:'{{仓库}}' },
        { label:'库位', token:'{{库位}}' }, { label:'去向', token:'{{去向}}' },
        { label:'司机', token:'{{司机}}' }, { label:'入库类型', token:'{{入库类型}}' },
        { label:'开单人', token:'{{开单人}}' }, { label:'米数', token:'{{米数}}' },
        { label:'重量', token:'{{重量}}' }, { label:'备注', token:'{{备注}}' },
        { label:'制单', token:'{{制单}}' }, { label:'打印时间', token:'{{打印时间}}' },
      ],
    };
  },
  computed: {
    invBillPartyLabel() {
      return this.invPrint.form && this.invPrint.form.BillType === '白胚入库' ? '客户 / 供应商' : '客户';
    },
    invBillDestinationLabel() {
      const type = this.invPrint.form && this.invPrint.form.BillType;
      return type === '白胚出库' ? '缸号 / 车间' : (type === '成品出库' ? '车牌 / 去向' : '去向');
    },
    invPaperDimensions() {
      const orientation = this.invPrint.cfg.orientation;
      if (orientation === 'custom') {
        return {
          width: Math.max(50, Number(this.invPrint.cfg.paperWidthMm) || 241),
          height: Math.max(50, Number(this.invPrint.cfg.paperHeightMm) || 140),
        };
      }
      return { width:241, height:140 };
    },
    invOutputDimensions() {
      const detected = this.invPrint.detectedPaper;
      const design = this.invPaperDimensions;
      if (!detected || !(Number(detected.widthMm) > 0) || !(Number(detected.heightMm) > 0)) {
        return { width:210, height:297, fit:true, paperName:'A4', detected:false };
      }
      const width = Number(detected.widthMm);
      const height = Number(detected.heightMm);
      const same = Math.abs(width - design.width) < 0.5 && Math.abs(height - design.height) < 0.5;
      return { width, height, fit:!same, paperName:detected.paperName || '当前纸型', detected:true };
    },
    invPaperLabel() {
      const output = this.invOutputDimensions;
      return `${output.paperName} · ${output.width.toFixed(1)} × ${output.height.toFixed(1)} mm`;
    },
    invPrintPaperPx() {
      const p = this.invOutputDimensions;
      return { w: Math.round(p.width * 96 / 25.4), h: Math.round(p.height * 96 / 25.4) };
    },
    invPrintPreviewDoc() {
      if (!this.invPrint.show) return '';
      return this.inventoryBillPrintHtml(this.invPrint.form, {
        title: this.invPrint.title,
        company: this.invPrint.company,
      });
    },
    invPaperScreenStyle() {
      const p = this.invPaperDimensions;
      return {
        width: (p.width * 96 / 25.4).toFixed(1) + 'px',
        height: (p.height * 96 / 25.4).toFixed(1) + 'px',
      };
    },
    invDesignerPaperStyle() {
      return this.invPaperScreenStyle;
    },
    invRulerMarks() {
      const height = this.invPaperDimensions.height, marks = [];
      for (let mm = 0; mm <= height; mm += 5) marks.push({ mm, pos:mm / height * 100, major:mm % 10 === 0 });
      return marks;
    },
    invHorizontalRulerMarks() {
      const width = this.invPaperDimensions.width, marks = [];
      for (let mm = 0; mm <= width; mm += 5) marks.push({ mm, pos:mm / width * 100, major:mm % 10 === 0 });
      return marks;
    },
    selectedInvElement() {
      return (this.invPrint.cfg.elements || []).find(el => el.id === this.invPrint.selectedElementId) || null;
    },
  },
  methods: {
    applyInvTemplate(cfg) {
      const next = Object.assign({}, this.invPrint.defaults);
      if (cfg && typeof cfg === 'object') Object.assign(next, cfg);
      if (next.layoutVersion !== 1 || !['half', 'custom'].includes(next.orientation)) {
        next.layoutVersion = 1;
        next.orientation = 'half';
        next.paperWidthMm = 241;
        next.paperHeightMm = 140;
      }
      next.elements = (Array.isArray(next.elements) && next.elements.length
        ? next.elements
        : this.invPrint.defaults.elements).map(e => Object.assign({}, e));
      this.invPrint.cfg = next;
    },
    async openInventoryBill(type, sourceId) {
      if (!sourceId) return ElementPlus.ElMessage.warning('批次信息不完整，无法生成业务单');
      try {
        const r = await this.apiFetch('/api/inventory-bills/ensure', {
          method: 'POST', body: JSON.stringify({ Type: type, SourceId: sourceId }),
        });
        const j = await r.json();
        if (!j.ok) return ElementPlus.ElMessage.error(j.message || '生成业务单失败');
        const form = Object.assign({}, j.data);
        if (form.BillDate) form.BillDate = String(form.BillDate).slice(0, 10);
        this.invPrint.source = Object.assign({}, form);
        this.invPrint.form = form;
        this.invPrint.title = String(form.BillType || '库存业务') + '单';
        this.invPrint.company = [this.syscfg && this.syscfg.company, this.syscfg && this.syscfg.factory].filter(Boolean).join(' · ');
        this.invPrint.show = true;
        this.loadInvPrinters();
      } catch (e) {
        ElementPlus.ElMessage.error('生成业务单失败：' + e.message);
      }
    },
    onInvPrinterChange(name) {
      const printer = (this.invPrint.printers || []).find((p) => p.name === name);
      const info = this.printerPaperInfo(printer);
      this.invPrint.detectedPaper = info || {
        widthMm:210, heightMm:297, paperName:'A4（未检测到，回退）', fallback:true,
      };
      this.$nextTick(() => this.fitInvPrintScale());
    },
    async loadInvPrinters() {
      if (!window.winAPI || !window.winAPI.listPrinters) {
        this.invPrint.printers = [];
        this.invPrint.printerName = '';
        this.onInvPrinterChange('');
        return;
      }
      this.invPrint.printerLoading = true;
      try {
        const result = await window.winAPI.listPrinters();
        const list = result && result.ok && Array.isArray(result.printers) ? result.printers : [];
        this.invPrint.printers = list.map((p) => {
          const info = this.printerPaperInfo(p);
          const status = p.status && p.status !== 'Normal' ? `（${p.status}）` : '';
          const paper = info ? ` · ${info.paperName} ${info.widthMm}×${info.heightMm}mm` : ' · 纸型未知';
          return { ...p, label:p.name + status + paper, info };
        });
        const existing = this.invPrint.printers.find((p) => p.name === this.invPrint.printerName);
        const selected = existing || this.invPrint.printers.find((p) => p.isDefault) || this.invPrint.printers[0];
        this.invPrint.printerName = selected ? selected.name : '';
        this.onInvPrinterChange(this.invPrint.printerName);
      } catch (e) {
        ElementPlus.ElMessage.error('打印机检测失败：' + (e.message || e));
        this.onInvPrinterChange('');
      } finally {
        this.invPrint.printerLoading = false;
      }
    },
    resetInventoryBillPrint() {
      if (!this.invPrint.source) return;
      this.invPrint.form = Object.assign({}, this.invPrint.source);
      this.invPrint.title = String(this.invPrint.form.BillType || '库存业务') + '单';
      this.invPrint.company = [this.syscfg && this.syscfg.company, this.syscfg && this.syscfg.factory].filter(Boolean).join(' · ');
    },
    async doPrintInventoryBill() {
      if (!this.invPrint.form) return;
      this.invPrint.printing = true;
      try {
        await this.printInventoryBill(this.invPrint.form, {
          title: this.invPrint.title,
          company: this.invPrint.company,
        });
      } finally {
        this.invPrint.printing = false;
      }
    },
    invElementStyle(el) {
      return {
        left: el.x + '%', top: el.y + '%', width: el.w + '%', height: el.h + '%',
        fontSize: el.fontSize + 'px', fontWeight: el.bold ? 700 : 400, textAlign: el.align || 'left',
      };
    },
    invResolveText(content, bill, printCfg = {}) {
      const b = bill || this.invPrint.form || {};
      const esc = v => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      const company = printCfg.company != null ? printCfg.company : this.invPrint.company;
      const title = printCfg.title != null ? printCfg.title : this.invPrint.title;
      const printTime = new Date().toLocaleString('zh-CN', { hour12:false }).replace(/\//g,'-');
      const map = {
        '{{公司}}': company || '', '{{单据标题}}': title || (String(b.BillType || '库存业务') + '单'),
        '{{单据类型}}': b.BillType || '', '{{单号}}': b.BillNo || '', '{{日期}}': b.BillDate || '',
        '{{客户}}': b.Customer || '', '{{批次号}}': b.BatchNo || '', '{{缸号}}': b.TankNo || '',
        '{{布种}}': b.FabricName || '', '{{颜色}}': b.Color || '', '{{等级}}': b.Grade || '',
        '{{仓库}}': b.Warehouse || '', '{{库位}}': b.Location || '', '{{去向}}': b.Destination || '',
        '{{司机}}': b.Driver || '', '{{入库类型}}': b.InType || '', '{{开单人}}': b.Operator || '',
        '{{米数}}': Number(b.Meters || 0).toFixed(2), '{{重量}}': Number(b.WeightKg || 0).toFixed(2),
        '{{备注}}': b.Remark || '', '{{制单}}': this.user ? this.user.name : '', '{{打印时间}}': printTime,
      };
      let html = esc(content || '');
      for (const [token, value] of Object.entries(map)) html = html.split(token).join(esc(value));
      return html.replace(/\n/g, '<br>');
    },
    invElementHtml(el, bill, printCfg = {}) {
      const b = bill || this.invPrint.form || {};
      const esc = v => String(v == null ? '' : v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      if (el.type === 'text') return this.invResolveText(el.content, b, printCfg);
      if (el.type === 'invInfo') {
        const destinationLabel = b.BillType === '白胚出库' ? '缸号 / 车间' : (b.BillType === '成品出库' ? '车牌 / 去向' : '去向');
        const partyLabel = b.BillType === '白胚入库' ? '客户 / 供应商' : '客户';
        const rows = [
          [partyLabel, b.Customer, '批次号', b.BatchNo],
          ['缸号', b.TankNo, '布种', b.FabricName],
          ['颜色', b.Color, '等级', b.Grade],
          ['仓库', b.Warehouse, '库位', b.Location],
          [destinationLabel, b.Destination, '司机', b.Driver],
          ['入库类型', b.InType, '开单人', b.Operator],
        ];
        return '<table class="inv-tpl-info"><tbody>' + rows.map(r =>
          `<tr><th>${esc(r[0])}</th><td>${esc(r[1] || '—')}</td><th>${esc(r[2])}</th><td>${esc(r[3] || '—')}</td></tr>`
        ).join('') + '</tbody></table>';
      }
      if (el.type === 'invItems') {
        const meters = Number(b.Meters || 0).toFixed(2), weight = Number(b.WeightKg || 0).toFixed(2);
        const itemName = [b.FabricName, b.Color].filter(Boolean).join(' · ') || '—';
        return `<table class="inv-tpl-items"><thead><tr><th style="width:10%">序号</th><th style="width:21%">批次号</th><th>布种 / 颜色</th><th style="width:17%">业务类型</th><th style="width:13%">米数</th><th style="width:14%">重量(kg)</th></tr></thead><tbody><tr><td style="text-align:center">1</td><td>${esc(b.BatchNo)}</td><td>${esc(itemName)}</td><td>${esc(b.BillType)}</td><td class="num">${meters}</td><td class="num">${weight}</td></tr><tr><td colspan="4" style="text-align:right;font-weight:700">合计</td><td class="num" style="font-weight:700">${meters}</td><td class="num" style="font-weight:700">${weight}</td></tr></tbody></table>`;
      }
      if (el.type === 'invRemark') {
        return `<div class="inv-tpl-remark"><b>备注</b>${esc(b.Remark || '—')}</div>`;
      }
      if (el.type === 'invSignatures') {
        return '<div class="inv-tpl-signs"><span>制单：</span><span>仓管：</span><span>经办：</span><span>客户签收：</span></div>';
      }
      return '';
    },
    addInvTextElement() {
      const id = 'inv_text_' + Date.now();
      this.invPrint.cfg.elements.push({ id, type:'text', x:10, y:10, w:35, h:5, content:'新增文字', fontSize:11, bold:false, align:'left' });
      this.invPrint.selectedElementId = id;
    },
    addInvFieldElement(field) {
      const id = 'inv_field_' + Date.now();
      this.invPrint.cfg.elements.push({ id, type:'text', x:10, y:16, w:28, h:5, content:field.token, fontSize:11, bold:false, align:'left' });
      this.invPrint.selectedElementId = id;
    },
    deleteInvElement() {
      const id = this.invPrint.selectedElementId;
      if (!id) return;
      this.invPrint.cfg.elements = this.invPrint.cfg.elements.filter(el => el.id !== id);
      this.invPrint.selectedElementId = '';
    },
    resetInvDesignerScroll() {
      this.$nextTick(() => {
        const el = this.$refs.invDesignerCanvas;
        if (el) el.scrollTo({ left:0, top:0 });
      });
    },
    fitInvPrintScale() {
      const view = this.$refs.invPrintView;
      if (!view) return;
      const w = view.clientWidth - 28;
      const p = this.invPrintPaperPx;
      this.invPrint.scale = Math.max(.3, Math.min(.85, w / p.w));
    },
    startInvElementDrag(event, el) {
      if (event.button !== 0) return;
      this.invPrint.selectedElementId = el.id;
      const paper = event.currentTarget.closest('.flow-design-paper');
      if (!paper) return;
      const rect = paper.getBoundingClientRect();
      const sx = event.clientX, sy = event.clientY, ox = el.x, oy = el.y;
      this.invPrint.showGuides = true; this.invPrint.guideX = el.x; this.invPrint.guideY = el.y;
      const move = ev => {
        el.x = Math.max(0, Math.min(100 - el.w, ox + (ev.clientX - sx) / rect.width * 100));
        el.y = Math.max(0, Math.min(100 - el.h, oy + (ev.clientY - sy) / rect.height * 100));
        this.invPrint.guideX = el.x; this.invPrint.guideY = el.y;
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); this.invPrint.showGuides = false; };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up, { once:true });
    },
    startInvElementResize(event, el) {
      if (event.button !== 0) return;
      const paper = event.currentTarget.closest('.flow-design-paper');
      if (!paper) return;
      const rect = paper.getBoundingClientRect();
      const sx = event.clientX, sy = event.clientY, ow = el.w, oh = el.h;
      this.invPrint.showGuides = true; this.invPrint.guideX = el.x + el.w; this.invPrint.guideY = el.y + el.h;
      const move = ev => {
        el.w = Math.max(3, Math.min(100 - el.x, ow + (ev.clientX - sx) / rect.width * 100));
        el.h = Math.max(2, Math.min(100 - el.y, oh + (ev.clientY - sy) / rect.height * 100));
        this.invPrint.guideX = el.x + el.w; this.invPrint.guideY = el.y + el.h;
      };
      const up = () => { window.removeEventListener('mousemove', move); window.removeEventListener('mouseup', up); this.invPrint.showGuides = false; };
      window.addEventListener('mousemove', move);
      window.addEventListener('mouseup', up, { once:true });
    },
    async saveInvTemplate() {
      const saved = await this.saveUserPreference('inventory_bill_print', this.invPrint.cfg);
      this.invPrint.templateShow = false;
      if (saved) ElementPlus.ElMessage.success('库存业务单模板已保存');
      else ElementPlus.ElMessage.error('库存业务单模板保存失败');
    },
    async resetInvTemplate() {
      this.invPrint.cfg = Object.assign({}, this.invPrint.defaults, {
        elements: this.invPrint.defaults.elements.map(e => Object.assign({}, e)),
      });
      this.invPrint.selectedElementId = '';
      const cleared = await this.deleteUserPreference('inventory_bill_print');
      if (cleared) ElementPlus.ElMessage.info('已恢复默认库存业务单模板');
      else ElementPlus.ElMessage.error('恢复默认库存业务单模板失败');
    },
    invPrintParts(bill, printCfg = {}) {
      const paper = this.invPaperDimensions;
      const output = this.invOutputDimensions;
      const elementsHtml = (this.invPrint.cfg.elements || []).map(el => {
        const style = [
          'position:absolute', `left:${el.x}%`, `top:${el.y}%`, `width:${el.w}%`, `height:${el.h}%`,
          `font-size:${(Number(el.fontSize || 10) * 0.75).toFixed(2)}pt`,
          `font-weight:${el.bold ? 700 : 400}`,
          `text-align:${el.align || 'left'}`, 'overflow:hidden', 'white-space:pre-wrap', 'box-sizing:border-box', 'line-height:1.25',
        ].join(';');
        return `<div style="${style}">${this.invElementHtml(el, bill, printCfg)}</div>`;
      }).join('');
      const designPage = `<div class="inv-design-page">${elementsHtml}</div>`;
      let panel = designPage;
      let outputCss = '';
      if (output.fit) {
        const scale = Math.min(output.width / paper.width, output.height / paper.height);
        const copyWidth = paper.width * scale;
        const left = (output.width - copyWidth) / 2;
        panel = '<div class="fg-fit-output">' +
          `<div class="fg-fit-copy" style="top:0mm;left:${left.toFixed(3)}mm;transform:scale(${scale.toFixed(6)})">${designPage}</div>` +
          '</div>';
        outputCss = `.fg-fit-output{position:relative;overflow:hidden;width:${output.width}mm;height:${output.height}mm;background:#fff}` +
          `.fg-fit-copy{position:absolute;left:0;width:${paper.width}mm;height:${paper.height}mm;transform-origin:top left}`;
      }
      const pageCss = `@page{size:${output.width}mm ${output.height}mm;margin:0}`;
      const css = '*{box-sizing:border-box}' + pageCss +
        'html,body{margin:0;padding:0;background:#fff;color:#111;font-family:SimSun,"宋体",serif}' +
        `.inv-design-page{position:relative;overflow:hidden;width:${paper.width}mm;height:${paper.height}mm;background:#fff;color:#111;font-family:SimSun,"宋体",serif}` +
        '.inv-tpl-info,.inv-tpl-items{width:100%;border-collapse:collapse;table-layout:fixed;font-size:inherit}' +
        '.inv-tpl-info th,.inv-tpl-info td,.inv-tpl-items th,.inv-tpl-items td{border:.6pt solid #111;padding:1.2mm 1.4mm;vertical-align:top}' +
        '.inv-tpl-info th,.inv-tpl-items th{background:#f2f2f2;font-weight:700;text-align:center}' +
        '.inv-tpl-info th{text-align:left;width:20%}.inv-tpl-items td.num{text-align:right}' +
        '.inv-tpl-remark{min-height:100%;border:1px solid #111;padding:2mm;font-size:inherit}.inv-tpl-remark b{display:block;margin-bottom:1mm}' +
        '.inv-tpl-signs{display:grid;grid-template-columns:repeat(4,1fr);gap:8mm;font-size:inherit}.inv-tpl-signs span{min-height:9mm;border-bottom:.6pt solid #111;padding-top:2mm}' + outputCss;
      return { css, inner: panel };
    },
    inventoryBillPrintHtml(bill, printCfg = {}) {
      const p = this.invPrintParts(bill, printCfg);
      return `<!doctype html><html><head><meta charset="utf-8"><style>${p.css}</style></head><body>${p.inner}</body></html>`;
    },
    async printInventoryBill(bill, printCfg = {}) {
      const html = this.inventoryBillPrintHtml(bill, printCfg);
      const paper = this.invOutputDimensions;
      if (window.winAPI && window.winAPI.printHtml) {
        try {
          const result = await window.winAPI.printHtml(html, paper.width, paper.height, this.invPrint.printerName,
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
  },
};
