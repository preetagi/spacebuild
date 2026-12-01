import { installLayoutWorker } from '/dist/engine/layout-worker.js';
import { GENERAL_APP_KIT } from '/dist/kits/general.js';
import { BUSINESS_APP_KIT } from '/dist/kits/business.js';

installLayoutWorker(self, [GENERAL_APP_KIT, BUSINESS_APP_KIT]);
