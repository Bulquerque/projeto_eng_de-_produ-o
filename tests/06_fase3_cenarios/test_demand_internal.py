"""Verificação local contra bundles runtime, sem imprimir dados empresariais."""

import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from tests.crypto_helpers import NODE_DECRYPT_HELPER  # noqa: E402

CODE = (
    NODE_DECRYPT_HELPER
    + r"""
import {loadRuntimeBundle} from './tests/runtime_bundle_support.mjs';
import {prepareDemandOperation} from './assets/js/phase3/demand-operation.js';
for (const companyId of ['empresa1','empresa2']) {
 const bundle=loadRuntimeBundle({companyId,decryptJson});
 const scenario={changes:{active_cds:bundle.model.active_cds}};
 const operation=prepareDemandOperation({companyId,scenario,baselineBundle:bundle,options:{mode:'premises',reallocate:false}});
 const result=operation.runMonth({seed:17,draw:1,month:1});
 if (!(result.service.demanded>0) || result.service.unserved!==0 || result.service.served!==result.service.demanded) throw new Error('contrato determinístico inválido');
 if (operation.metadata.unit !== (companyId==='empresa1'?'kg':'BRL')) throw new Error('unidade inválida');
}
"""
)


def test_internal_demand_runtime_both_tenants():
    result = subprocess.run(['node', '--input-type=module', '-e', CODE], cwd=ROOT, text=True, capture_output=True)
    assert result.returncode == 0, 'Falha no contrato protegido de demanda: ' + result.stderr


if __name__ == '__main__':
    test_internal_demand_runtime_both_tenants()
