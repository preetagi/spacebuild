import test from 'node:test';
import assert from 'node:assert/strict';
import { VirtualLayoutRuntime } from '../dist/index.js';
import { GENERAL_APP_KIT } from '../dist/kits/general.js';

test('E2E: Bank transfer confirmation layout & interaction execution', () => {
  let clickedAction = '';
  const runtime = new VirtualLayoutRuntime({
    kits: [GENERAL_APP_KIT],
    onAction: (action) => {
      clickedAction = action;
    }
  });

  const stream = "box-'Confirm Transfer' resource-'avatar';'Alex Vance';usr_9821 box-'Are you sure you want to send $400.00?' button-'Approve Transfer';confirm_tx button-'Cancel';abort_tx";

  const { frame, a11y } = runtime.execute(stream, { containerWidth: 420 });

  assert.equal(frame.records.length, 5);
  assert.equal(a11y.nodeCount, 6);

  // Verify coordinates
  const approveBtn = frame.records[3];
  assert.equal(approveBtn.actionCallback, 'confirm_tx');
  const [bx, by, bw, bh] = approveBtn.bounds;

  // Simulate click on the Approve button
  const hit = runtime.handlePointerClick(bx + 10, by + 10);
  assert.ok(hit);
  assert.equal(hit.id, approveBtn.id);
  assert.equal(clickedAction, 'confirm_tx');
});

test('E2E: Food delivery order receipt layout execution', () => {
  const runtime = new VirtualLayoutRuntime({ kits: [GENERAL_APP_KIT] });
  const stream = "box-'Order Delivered' resource-'icon';'Success Checkmark';icon_check box-'Total: $24.50 from Pizza Hut' resource-'receipt_pdf';'Download Invoice';file_0821 button-'Contact Support';open_chat";

  const { frame, a11y } = runtime.execute(stream, { containerWidth: 480 });

  assert.equal(frame.records.length, 5);
  assert.ok(frame.totalHeight > 100);

  // Check screen reader serialization
  const mirrorText = a11y.root.children?.map(c => `[${c.role}] ${c.label}`).join(' -> ');
  assert.ok(mirrorText?.includes('[text] Order Delivered'));
  assert.ok(mirrorText?.includes('[image] icon: Success Checkmark'));
  assert.ok(mirrorText?.includes('[button] Contact Support'));
});
