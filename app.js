const byId = (id) => document.getElementById(id);
const labels = { pass: '通过', reject: '驳回', ambiguous: '待复核' };
const versionSelect = byId('version');
const materialSelect = byId('material');
const connectionFact = '附签与外包装之间存在连续连接线';

function audit(sample, version, threshold = sample.rule_versions[version]) {
  // 规则判断始终读取同一份已定位证据。审核日期取任务申报值。
  function readField(materialId, field) {
    const prefix = `${field}：`;
    return sample.evidence.find(({ material_id, fact }) =>
      material_id === materialId && fact.startsWith(prefix)
    )?.fact.slice(prefix.length);
  }
  const labelModel = readField('demo-package', '型号');
  const proofModel = readField('demo-proof', '覆盖型号');
  const labelNumber = readField('demo-package', '材料编号');
  const proofNumber = readField('demo-proof', '材料编号');
  const starts = readField('demo-proof', '有效起始日');
  const ends = readField('demo-proof', '有效截止日');
  const attached = sample.evidence.some(({ fact }) => fact === connectionFact);
  const size = sample.dimensions_mm;
  let label = 'pass';
  let reason = `${size} mm < ${threshold} mm，允许固定附签。包装与证明的型号、编号和有效期均通过校验。`;
  if (attached && size >= threshold) {
    label = 'reject';
    reason = `${size} mm ≥ ${threshold} mm，当前版本要求标签位于外包装。`;
  } else if ((labelModel && labelModel !== sample.declared_model) ||
             (proofModel && proofModel !== sample.declared_model) ||
             (labelNumber && proofNumber && labelNumber !== proofNumber) ||
             (starts && sample.review_date < starts) || (ends && sample.review_date > ends)) {
    label = 'reject';
    reason = '型号、材料编号或有效期校验失败。';
  } else if (!attached || ![labelModel, proofModel, labelNumber, proofNumber, starts, ends].every(Boolean)) {
    label = 'ambiguous';
    reason = '当前可定位证据不足，需复核缺失字段或附签连接。';
  }
  return { audit_unit_id: sample.audit_unit_id, rule_id: 'DEMO-LAMP', rule_version: version,
    artifact_version: `demo-lamp-${version}`, execution_status: 'completed', applicability: 'applicable',
    label, reason, evidence: sample.evidence, source_ocr_trace_id: sample.source_ocr_trace_id };
}

function createVerdict(result, primary) {
  const card = document.createElement('article');
  card.className = `verdict${primary ? ' current' : ''}`;
  const title = document.createElement('p');
  title.className = 'verdict-title';
  title.textContent = `${primary ? '本单结论' : '规则对比'} · ${result.rule_version}`;
  const badge = document.createElement('span');
  badge.className = `status ${result.label}`;
  badge.textContent = `${labels[result.label]} · ${result.label.toUpperCase()}`;
  title.append(badge);
  const reason = document.createElement('p');
  reason.className = 'reason';
  reason.textContent = result.reason;
  card.append(title, reason);
  return card;
}

function runDemo(sample) {
  const materialLabels = { 'demo-package': '自建包装图', 'demo-proof': '自建证明页' };
  const keyEvidence = sample.evidence.filter(({ fact }) =>
    fact === connectionFact || fact.startsWith('覆盖型号：')
  );
  let selectedFact = null;
  let submitted;

  function renderResults() {
    const primary = versionSelect.value;
    const other = Object.keys(sample.rule_versions).find((version) => version !== primary);
    submitted = { ...audit(sample, primary), trace_id: crypto.randomUUID() };
    byId('verdicts').replaceChildren(createVerdict(submitted, true), createVerdict(audit(sample, other), false));
  }

  function renderMaterial() {
    const material = sample.materials.find(({ id }) => id === materialSelect.value);
    const image = byId('image');
    image.src = material.path;
    image.alt = materialLabels[material.id];
    byId('source').textContent = `材料 ID ${material.id} · 源页 ${material.page}`;
    const findings = selectedFact ? [selectedFact] : sample.evidence.filter(({ material_id }) => material_id === material.id);
    const boxes = findings.map(({ bbox: [left, top, right, bottom], fact }) => {
      const box = document.createElement('span');
      const kind = fact === connectionFact || fact.startsWith('可见') ? ' rule' : '';
      box.className = `bbox${kind}${selectedFact ? ' selected' : ''}`;
      box.style.left = `${left * 100}%`;
      box.style.top = `${top * 100}%`;
      box.style.width = `${(right - left) * 100}%`;
      box.style.height = `${(bottom - top) * 100}%`;
      return box;
    });
    byId('boxes').replaceChildren(...boxes);
    byId('focus').textContent = selectedFact ? `已定位 · ${selectedFact.fact}` : '';
    byId('show-all').hidden = !selectedFact;
    for (const button of byId('evidence-links').children) {
      button.setAttribute('aria-pressed', button.textContent === selectedFact?.fact);
    }
  }

  for (const entry of keyEvidence) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = entry.fact;
    button.addEventListener('click', () => {
      selectedFact = entry;
      materialSelect.value = entry.material_id;
      renderMaterial();
      const panel = byId('evidence-heading');
      if (panel.getBoundingClientRect().top < 0 || byId('image').getBoundingClientRect().bottom > window.innerHeight) {
        panel.scrollIntoView({ block: 'start' });
      }
    });
    byId('evidence-links').append(button);
  }
  versionSelect.addEventListener('change', renderResults);
  function clearFocus() {
    selectedFact = null;
    renderMaterial();
  }
  materialSelect.addEventListener('change', clearFocus);
  byId('show-all').addEventListener('click', clearFocus);
  byId('export').addEventListener('click', () => {
    const contents = new Blob([`${JSON.stringify(submitted)}\n`], { type: 'application/x-ndjson' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(contents);
    link.download = 'o2-demo-audit.jsonl';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  });
  byId('try-guard').addEventListener('click', () => {
    const baseline = audit(sample, '3.0');
    const candidate = audit(sample, '3.0', 105);
    const changed = baseline.label !== candidate.label;
    byId('guard-result').textContent = changed
      ? `已拦截候选。回归发现 1 条错误，${labels[baseline.label]}变为${labels[candidate.label]}。`
      : '候选通过当前案例的回归校验。';
  });

  byId('dimensions').textContent = `${sample.dimensions_mm} mm`;
  byId('model').textContent = sample.declared_model;
  byId('review-date').textContent = sample.review_date;
  renderResults();
  renderMaterial();
  byId('loading').hidden = true;
  byId('workspace').hidden = false;
  byId('provenance').hidden = false;
}

try {
  const response = await fetch('./case.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  runDemo(await response.json());
} catch (error) {
  byId('loading').textContent = '审核案例载入失败，请刷新页面。';
  console.error(error);
}
