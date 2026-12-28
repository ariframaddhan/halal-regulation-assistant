// Kept apart from lib/preferences.ts, because the root layout (a server component) needs these.

export const LANGUAGE_KEY = "bahasa";
export const SWITCHED_KEY = "bahasa-diganti"; // when the language was last changed
export const THEME_KEY = "tema";

/** Runs in <head>, so a saved theme and language are on <html> before anything is painted. */
export const PREFERENCES_SCRIPT = `(function(){try{
var d=document.documentElement,t=localStorage.getItem("${THEME_KEY}");
if(t==="dark"||t==="light")d.setAttribute("data-theme",t);
if(localStorage.getItem("${LANGUAGE_KEY}")==="en")d.lang="en";
}catch(e){}})()`;
