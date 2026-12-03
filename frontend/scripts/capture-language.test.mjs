import assert from 'node:assert/strict';
import test from 'node:test';
import {captureAge, flybyDistance, rarity} from '../src/domain/plainLanguage.ts';

const receipt='2026-12-03T00:55:47.373002+00:00', origin=Date.parse(receipt);
test('capture age follows the CAD acquisition clock without invalidating an older capture',()=>{
  for(const [minutes, label] of [[0,'Less than a minute old'],[59,'59 min old'],[60,'1 h 0 min old'],[48*60,'2 d 0 h old'],[-1,'Capture clock is ahead of this device']])
    assert.equal(captureAge(receipt,origin+minutes*60000),label);
  assert.equal(captureAge(null,origin),'Age unavailable');
});
test('distance and rarity preserve reference populations and avoid hazard or Moon-location claims',()=>{
  assert.equal(flybyDistance(0.509534,195864.788634),'196,000 km · about halfway to the mean lunar distance');
  assert.equal(flybyDistance(2.936,1128620.1879),'1,129,000 km · 2.94 times the mean lunar distance');
  assert.equal(rarity(99.390589569161),'Top 0.6% by rarity in the fitted reference, not danger');
});
