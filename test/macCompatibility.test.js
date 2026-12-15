import test from 'node:test';
import assert from 'node:assert/strict';
import { deploymentVersions, newerThan } from '../scripts/check-macos-compatibility.mjs';

test('checks deployment targets for every slice, ignoring SDK and dylib versions', () => {
  const versions = deploymentVersions(`Load command 1
      cmd LC_BUILD_VERSION
 platform 1
    minos 12.0
      sdk 15.0
   ntools 1
     tool LD
  version 23.0
Load command 2
      cmd LC_LOAD_DYLIB
  current version 100.0.0
Load command 0
      cmd LC_VERSION_MIN_MACOSX
  version 13.0
      sdk 15.0
`);
  assert.deepEqual(versions, ['12.0', '13.0']);
  assert.equal(newerThan(versions[0], '12.0.0'), false);
  assert.equal(newerThan(versions[1], '12.0.0'), true);
  assert.equal(newerThan('12.1', '12.0.0'), true);
  assert.equal(newerThan('11.7.10', '12.0.0'), false);
});
