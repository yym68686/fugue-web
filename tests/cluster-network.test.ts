import test from "node:test";
import assert from "node:assert/strict";
import { formatMetric, networkQuery } from "@/lib/admin/cluster-network";

test("network query bounds and node identity are enforced", () => {
  for (const input of ["node=..","node=x%2Fy","window=1y","stall_ms=30000","stall_ms=NaN","node="]) {
    assert.equal(networkQuery(new URLSearchParams(input)), null);
  }
  const safe = networkQuery(new URLSearchParams("window=7d&node=node-a&token=unused"));
  assert.equal(safe?.toString(),"window=7d&stall_ms=5000&node=node-a");
});

test("network readings preserve measured zeros and distinguish bits, bytes and fractions", () => {
  const sample = { value: 0, observed_at: new Date().toISOString(), samples: 15 };
  assert.equal(formatMetric("stall_ratio",sample),"0%");
  assert.equal(formatMetric("stall_ratio",{...sample,samples:0}),"—");
  assert.equal(formatMetric("stall_ratio",{...sample,value:.013}),"1.3%");
  assert.equal(formatMetric("inbound_bps",{...sample,value:5e6}),"5 Mbps");
  assert.equal(formatMetric("read_p95_ms",{...sample,value:5500}),"5.5 s");
  assert.equal(formatMetric("rtt_ms"),"—");
});
