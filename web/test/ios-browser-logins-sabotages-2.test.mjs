// One half of the sabotages of the logins at the streamed browser in the iOS app, each red (fixtures/ios-browser-sabotages.mjs): this file is part 2. With CBASE_IOS_SOUND=1 every scenario also runs without its
// sabotage and has to give what is right.
//
// macOS only (xcrun; latch.json `onlyMacOS`). Run:  node --test web/test/ios-browser-logins-sabotages-2.test.mjs
import { test } from "node:test";
import { part } from "./fixtures/ios-browser-sabotages.mjs";

part(test, 2);
