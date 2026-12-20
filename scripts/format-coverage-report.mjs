// Keep summary sections legible and give each exhaustive per-gem record one diff line.
export function formatCoverageReport(report) {
  const fields = Object.entries(report).map(([key, value]) => {
    const body = key === 'gems' || key === 'gemAttempts'
      ? '[\n' + value.map(record => '    ' + JSON.stringify(record)).join(',\n') + '\n  ]'
      : JSON.stringify(value, null, 2).replaceAll('\n', '\n  ');
    return '  ' + JSON.stringify(key) + ': ' + body;
  });
  return '{\n' + fields.join(',\n') + '\n}\n';
}
