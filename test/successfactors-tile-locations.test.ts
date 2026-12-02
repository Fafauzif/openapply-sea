import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchBoard } from "../src/sources/successfactors.js";

test("SuccessFactors ties city and location tile values to the requisition", async t => {
  const listing = `
    <ul id="job-tile-list">
      <li class="job-tile">
        <a class="jobTitle-link" href="/job/first/111/">Product Intern</a>
        <div id="job-111-desktop-section-city-value">Jakarta</div>
        <div class="section-field location" id="job-111-desktop-section-location">
          <span id="job-111-desktop-section-location-label" aria-describedby="job-111-desktop-section-location-value">Location</span>
          <div id="job-111-desktop-section-location-value"><span>Jakarta</span>, Indonesia</div>
        </div>
        <a class="jobTitle-link" href="/job/first/111/">Product Intern</a>
        <div id="job-111-mobile-section-location-value">Jakarta, Indonesia</div>
      </li>
      <li class="job-tile">
        <a class="jobTitle-link" href="/job/second/222/">Sales Operations Intern</a>
        <div id="job-222-desktop-section-city-value">   </div>
        <div id="job-222-tablet-section-city-value">Kota Jakarta Selatan</div>
      </li>
      <li class="job-tile">
        <a class="jobTitle-link" href="/job/third/333/">Global Customer Experience Associate</a>
        <div id="job-333-desktop-section-location-value">Singapore, SG</div>
      </li>
      <li class="job-tile">
        <a class="jobTitle-link" href="/job/fourth/444/">Research Assistant</a>
        <div id="job-999-mobile-section-location-value">Bogor, Indonesia</div>
      </li>
    </ul>`;
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request) => {
    assert.equal(String(url), "https://careers.example.com/search/?q=intern");
    return new Response(listing);
  });

  const rows = await fetchBoard("careers.example.com");
  assert.deepEqual(rows.map(row => row.location), ["Jakarta, Indonesia", "Kota Jakarta Selatan", "Singapore, SG", ""]);
  assert.equal(rows[0].applyUrl, "https://careers.example.com/job/first/111/");
});
