import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseMetrics, redact, within } from './admin.ts'

test('parseMetrics keeps only the metrics shown, from Navidrome 0.64.2 output', () => {
  const text = [
    '# HELP go_goroutines Number of goroutines',
    'go_goroutines 42',
    'db_model_totals{model="album"} 506',
    'db_model_totals{model="media"} 1000',
    'media_scan_last{success="true"} 1.79594410155079e+09',
    'navidrome_info{version="0.64.2 (10114574)"} 1',
    'process_resident_memory_bytes 5.8953728e+07',
    'process_start_time_seconds 1.79594409907e+09',
    'go_memstats_frees_total 1234',
  ].join('\n')
  assert.deepEqual(parseMetrics(text), {
    go_goroutines: 42,
    'db.album': 506,
    'db.media': 1000,
    lastScan: 1795944101.55079,
    version: '0.64.2 (10114574)',
    process_resident_memory_bytes: 58953728,
    process_start_time_seconds: 1795944099.07,
  })
})

test('redact strips URLs, query strings and credential parameters', () => {
  const msg = redact('fetch http://navidrome:4533/rest/ping.view?u=me&t=abc&s=def failed; api_key=SECRET t=x')
  assert.doesNotMatch(msg, /abc|def|SECRET|navidrome:4533|t=x/)
})

test('within turns failures and timeouts into a reason, never a throw', async () => {
  assert.deepEqual(await within(50, async () => 7), { ok: true, value: 7 })
  assert.deepEqual(await within(50, async () => Promise.reject(new Error('boom'))), { ok: false, reason: 'boom' })
  const slow = await within(20, () => new Promise((r) => setTimeout(r, 200)))
  assert.equal(slow.ok, false)
})
