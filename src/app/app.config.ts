import { LocationStrategy, TrailingSlashPathLocationStrategy } from '@angular/common';
import { ApplicationConfig, provideBrowserGlobalErrorListeners } from '@angular/core';
import { provideClientHydration, withNoIncrementalHydration } from '@angular/platform-browser';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { routes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes, withComponentInputBinding()),
    // Pages live at <path>/index.html; keep the slash the canonical URL has.
    { provide: LocationStrategy, useClass: TrailingSlashPathLocationStrategy },
    // Incremental hydration (on by default since Angular 22) adds inline event
    // replay scripts, which the default CSP (script-src 'self') blocks.
    provideClientHydration(withNoIncrementalHydration()),
  ],
};
