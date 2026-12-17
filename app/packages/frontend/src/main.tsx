//-----------------------------------------------------------------------
// <copyright company="Microsoft Corporation">
//        Copyright (c) Microsoft Corporation.  All rights reserved.
//        Licensed under the MIT license. See LICENSE file in the project root for full license information.
// </copyright>
//-----------------------------------------------------------------------

import { createRoot } from 'react-dom/client';

import { Root } from './Root';
import { bootstrapAuth } from './services/rayfin-auth.service';

// 丸ゴシックはアプリに同梱する（Windows には入っていないため。外部の CDN は使わない）
import '@fontsource/m-plus-rounded-1c/400.css';
import '@fontsource/m-plus-rounded-1c/500.css';
import '@fontsource/m-plus-rounded-1c/700.css';
import '@fontsource/m-plus-rounded-1c/800.css';
import './global.css';

const rayfinAuthService = await bootstrapAuth();

createRoot(document.getElementById('root')!).render(
  <Root rayfinAuthService={rayfinAuthService} />
);
