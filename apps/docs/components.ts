import { defineComponents } from "blume";

// Blume's own pieces, replaced one by one so that the docs read like the app.
export default defineComponents({
  layout: {
    Header: "./components/Header.astro",
    Sidebar: "./components/Sidebar.astro",
    // The top row already says where the page is.
    Breadcrumbs: "./components/Nothing.astro",
    TableOfContents: "./components/Outline.astro",
    Pagination: "./components/Pagination.astro",
    Footer: "./components/Footer.astro",
  },
});
