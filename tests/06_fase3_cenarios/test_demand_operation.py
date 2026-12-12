"""Testes sintéticos públicos da lei triangular e alocação operacional."""

import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CODE = r"""
import assert from 'node:assert/strict';
import { triangularQuantile, resolveDemandProfile } from './assets/js/phase3/demand-laws.js';
import { prepareDemandOperation } from './assets/js/phase3/demand-operation.js';
const triangle={a:.2,m:1,b:1.8};
assert.equal(triangularQuantile(0,triangle),.2); assert.equal(triangularQuantile(.5,triangle),1); assert.equal(triangularQuantile(1,triangle),1.8);
const profile=resolveDemandProfile('empresa1',{rho:0,temporalRho:0});
const explicitTriangular=resolveDemandProfile('empresa1',{rho:0,temporalRho:0,distribution:'triangular'});
const fixture={flows:[{flow_id:'f1',flow_type:'cd_to_destination',cd:'A',destination:'D',destination_uf:'SP',annual_weight_kg:120,monthly_weight_kg:10,origin_code:2000}],core_data:{distance_matrix:[{ORIGEM:'A',DESTINO:'D',UF_ORIGEM:'SP','Distancia(KM)':100,'Frete (R$/Kg)':2},{ORIGEM:'B',DESTINO:'D',UF_ORIGEM:'RJ','Distancia(KM)':200,'Frete (R$/Kg)':3}]}};
const scenario={changes:{active_cds:['A','B']}};
const op=prepareDemandOperation({companyId:'empresa1',scenario,baselineBundle:fixture,options:{mode:'premises',capacities:{A:5},reallocate:true}});
const result=op.runMonth({seed:1,draw:1,month:1}); assert.equal(result.service.demanded,10); assert.equal(result.service.served,10); assert.equal(result.service.reallocated,5); assert.equal(result.service.unserved,0);
const zero=prepareDemandOperation({companyId:'empresa1',scenario,baselineBundle:fixture,options:{mode:'premises',capacities:{A:0,B:0}}}).runMonth({seed:1,draw:1,month:1}); assert.equal(zero.service.served,0); assert.equal(zero.service.unserved,10);
const unlimited=prepareDemandOperation({companyId:'empresa1',scenario,baselineBundle:fixture,options:{mode:'premises'}}).runMonth({seed:1,draw:1,month:1}); assert.equal(unlimited.service.fill_rate,1);
const draws=Array.from({length:12000},(_,i)=>triangularQuantile((i+.5)/12000,triangle)); const mean=draws.reduce((a,b)=>a+b,0)/draws.length; assert.ok(Math.abs(mean-1)<.002);
const custom=resolveDemandProfile('empresa1',{byUF:false,triangle,distribution:'triangular'}); assert.equal(custom.mean,1); assert.ok(Math.abs(custom.variance-.10666666666666667)<1e-12); assert.ok(Math.abs(custom.sd-Math.sqrt(custom.variance))<1e-12); assert.equal(custom.byUF,null);
assert.equal(resolveDemandProfile('empresa1',{triangle}).byUF,null); assert.throws(()=>resolveDemandProfile('empresa1',{byUF:false,triangle:{a:1,m:0,b:2}}),RangeError); assert.throws(()=>resolveDemandProfile('empresa1',{byUF:false,triangle:{a:-1,m:0,b:2}}),RangeError); assert.throws(()=>resolveDemandProfile('empresa1',{byUF:false,triangle,transferFactor:1.1}),/amplitude/i); assert.throws(()=>resolveDemandProfile('empresa1',{byUF:false,triangle,distribution:'other'}),RangeError);
for (const distribution of ['triangular','uniform','lognormal']) { const lawProfile=resolveDemandProfile('empresa1',{byUF:false,triangle,distribution}); assert.equal(lawProfile.distribution,distribution); assert.ok(Math.abs(lawProfile.mean-custom.mean)<1e-12); assert.ok(Math.abs(lawProfile.variance-custom.variance)<1e-12); }
const sampler=(await import('./assets/js/phase3/demand-laws.js')).prepareDemandSampler;
const defaultDraw=sampler([{key:'legacy',uf:'SP'}],profile,{seasonal:false}); const explicitDraw=sampler([{key:'legacy',uf:'SP'}],explicitTriangular,{seasonal:false}); for(let draw=1;draw<=100;draw++) assert.deepEqual([...defaultDraw({seed:77,draw,month:5})],[...explicitDraw({seed:77,draw,month:5})]);
const p={...profile,rho:0,temporalRho:0}; const ds=sampler([{key:'x',uf:'SP'},{key:'y',uf:'RJ'}],p,{seasonal:false}); const xs=[],ys=[]; for(let i=1;i<=3000;i++){const v=ds({seed:42,draw:i,month:1});xs.push(v[0]);ys.push(v[1]);} const corr=(a,b)=>{const ma=a.reduce((s,x)=>s+x,0)/a.length,mb=b.reduce((s,x)=>s+x,0)/b.length;return a.reduce((s,x,i)=>s+(x-ma)*(b[i]-mb),0)/Math.sqrt(a.reduce((s,x)=>s+(x-ma)**2,0)*b.reduce((s,x)=>s+(x-mb)**2,0));}; assert.ok(Math.abs(corr(xs,ys))<.08);
const sampleProfile={...profile,a:.2,m:1,b:1.8,seasonal:Array(12).fill(1),byUF:null};
for(const distribution of ['triangular','uniform','lognormal']) {const point=resolveDemandProfile('empresa1',{byUF:false,triangle:{a:2,m:2,b:2},distribution});assert.equal(point.mean,2);assert.equal(point.variance,0);const constant=sampler([{key:'point-'+distribution,uf:'SP'}],point,{seasonal:false});assert.equal(constant({seed:5,draw:1,month:1})[0],2);}
const sample=sampler([{key:'one',uf:'SP'}],{...sampleProfile,...custom,distribution:'triangular'},{seasonal:false}); const observed=Array.from({length:5000},(_,i)=>sample({seed:71,draw:i+1,month:1})[0]); const observedMean=observed.reduce((a,b)=>a+b,0)/observed.length; const observedVar=observed.reduce((a,b)=>a+(b-observedMean)**2,0)/observed.length; assert.ok(Math.abs(observedMean-mean)<.025); assert.ok(Math.abs(observedVar-.1066666666667)<.012);
for (const distribution of ['uniform','lognormal']) { const law=resolveDemandProfile('empresa1',{byUF:false,triangle,distribution}); const gen=sampler([{key:'moment-'+distribution,uf:'SP'}],law,{seasonal:false}); const values=Array.from({length:7000},(_,i)=>gen({seed:701,draw:i+1,month:1})[0]); const avg=values.reduce((a,b)=>a+b,0)/values.length; const variance=values.reduce((a,b)=>a+(b-avg)**2,0)/values.length; assert.ok(Math.abs(avg-law.mean)<.025,distribution+' mean'); assert.ok(Math.abs(variance-law.variance)<.018,distribution+' variance'); }
const shared=sampler([{key:'common-a',uf:'SP'},{key:'common-b',uf:'SP'}],{...sampleProfile,rho:.55},{seasonal:false}); const commonA=[],commonB=[]; for(let i=1;i<=3000;i++){const v=shared({seed:93,draw:i,month:1});commonA.push(v[0]);commonB.push(v[1]);} assert.ok(corr(commonA,commonB)>.42 && corr(commonA,commonB)<.68);
const twice=op.runMonth({seed:1,draw:1,month:1,demandMultiplier:2}); assert.equal(twice.service.demanded,20); assert.equal(twice.service.unserved+twice.service.served,twice.service.demanded); assert.equal(twice.service.by_destination.reduce((s,x)=>s+x.demanded,0),twice.service.demanded); assert.ok(twice.service.by_cd.every(cd=>cd.capacity===null || cd.served<=cd.capacity+1e-9));
const seasonal=ds({seed:3,draw:1,month:1}); assert.equal(seasonal.length,2); assert.ok(seasonal.every(Number.isFinite));
"""


def test_public_demand_contracts():
    result = subprocess.run(['node', '--input-type=module', '-e', CODE], cwd=ROOT, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr


if __name__ == '__main__':
    test_public_demand_contracts()
