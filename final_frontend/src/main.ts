import { inject, provideAppInitializer } from '@angular/core';
import { AppInstall } from './app/shared/app-install';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { bootstrapApplication } from '@angular/platform-browser';
import { provideRouter, withInMemoryScrolling } from '@angular/router';
import { App } from './app/app';
import { routes } from './app/app.routes';
import { sessionInterceptor } from './app/core/auth/session.interceptor';

bootstrapApplication(App, {
  providers: [
    provideAppInitializer(() => { inject(AppInstall); }),
    provideRouter(routes, withInMemoryScrolling({ scrollPositionRestoration: 'enabled' })),
    provideHttpClient(withInterceptors([sessionInterceptor])),
  ],
}).catch(console.error);
