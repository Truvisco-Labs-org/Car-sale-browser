/* Car Sale Browser — front end */
(function () {
  'use strict';

  var $ = function (sel) { return document.querySelector(sel); };
  var ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function (ch) {
      return ESC_MAP[ch];
    });
  }

  var usd = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0,
  });
  var num = new Intl.NumberFormat('en-US');

  var els = {
    searchForm: $('#searchForm'),
    filterForm: $('#filterForm'),
    zip: $('#zip'),
    radius: $('#radius'),
    formError: $('#formError'),
    make: $('#make'),
    model: $('#model'),
    body: $('#body'),
    fuel: $('#fuel'),
    priceMin: $('#priceMin'),
    priceMax: $('#priceMax'),
    milesMax: $('#milesMax'),
    yearMin: $('#yearMin'),
    sort: $('#sort'),
    resetBtn: $('#resetBtn'),
    grid: $('#grid'),
    pagination: $('#pagination'),
    resultsTitle: $('#resultsTitle'),
    resultsMeta: $('#resultsMeta'),
    demoBanner: $('#demoBanner'),
    sourcePill: $('#sourcePill'),
    sourceText: $('#sourceText'),
  };

  var state = {
    filters: null,
    total: null,
    page: 1,
    limit: 20,
    loading: false,
    requestId: 0,
    hasSearched: false,
  };

  function digitsOnly(v) {
    return String(v || '').replace(/\D/g, '');
  }

  function defaultFilters() {
    return {
      zip: '',
      radius: '50',
      make: '',
      model: '',
      body: '',
      condition: '',
      fuel: '',
      yearMin: '',
      priceMin: '',
      priceMax: '',
      milesMax: '',
      sort: 'newest',
      page: 1,
    };
  }

  function checkedCondition() {
    var el = document.querySelector('input[name="condition"]:checked');
    return el ? el.value : '';
  }

  function collectFilters(page) {
    return {
      zip: digitsOnly(els.zip.value).slice(0, 5),
      radius: els.radius.value,
      make: els.make.value.trim(),
      model: els.model.value.trim(),
      body: els.body.value,
      condition: checkedCondition(),
      fuel: els.fuel.value,
      yearMin: els.yearMin.value,
      priceMin: digitsOnly(els.priceMin.value),
      priceMax: digitsOnly(els.priceMax.value),
      milesMax: els.milesMax.value,
      sort: els.sort.value,
      page: page || 1,
    };
  }

  function syncInputs(f) {
    els.zip.value = f.zip || '';
    els.radius.value = f.radius || '50';
    els.make.value = f.make || '';
    els.model.value = f.model || '';
    els.body.value = f.body || '';
    els.fuel.value = f.fuel || '';
    els.yearMin.value = f.yearMin || '';
    els.priceMin.value = f.priceMin || '';
    els.priceMax.value = f.priceMax || '';
    els.milesMax.value = f.milesMax || '';
    els.sort.value = f.sort || 'newest';
    var radios = document.querySelectorAll('input[name="condition"]');
    for (var i = 0; i < radios.length; i++) {
      radios[i].checked = radios[i].value === (f.condition || '');
    }
  }

  function filtersFromUrl() {
    var f = defaultFilters();
    var p = new URLSearchParams(window.location.search);
    var zip = digitsOnly(p.get('zip') || '').slice(0, 5);
    if (zip.length === 5) f.zip = zip;
    var keys = ['radius', 'make', 'model', 'body', 'condition', 'fuel', 'yearMin', 'priceMin', 'priceMax', 'milesMax', 'sort'];
    keys.forEach(function (k) {
      var v = p.get(k);
      if (v) f[k] = v;
    });
    // Trust the controls for constrained selects/radios.
    var tmp = collectFilters(1);
    var allowed = {
      radius: ['10', '25', '50', '100', '150', '250'],
      body: ['', 'SUV', 'Car', 'Truck', 'Minivan', 'Van'],
      condition: ['', 'new', 'used', 'cpo'],
      fuel: ['', 'Gasoline', 'Hybrid', 'Plug-In Hybrid', 'Electric', 'Diesel'],
      sort: ['newest', 'price_asc', 'price_desc', 'miles_asc', 'year_desc'],
    };
    Object.keys(allowed).forEach(function (k) {
      if (allowed[k].indexOf(f[k]) === -1) f[k] = tmp[k];
    });
    return f;
  }

  function writeUrl(f) {
    var p = new URLSearchParams();
    p.set('zip', f.zip);
    if (f.radius !== '50') p.set('radius', f.radius);
    ['make', 'model', 'body', 'condition', 'fuel', 'yearMin', 'priceMin', 'priceMax', 'milesMax'].forEach(function (k) {
      if (f[k]) p.set(k, f[k]);
    });
    if (f.sort !== 'newest') p.set('sort', f.sort);
    if (f.page > 1) p.set('page', String(f.page));
    var qs = p.toString();
    var next = window.location.pathname + (qs ? '?' + qs : '');
    if (next !== window.location.pathname + window.location.search) {
      window.history.replaceState(null, '', next);
    }
  }

  function setSource(mode) {
    els.sourcePill.dataset.state = mode;
    els.sourceText.textContent =
      mode === 'live' ? 'Live inventory' :
      mode === 'demo' ? 'Demo data' :
      mode === 'error' ? 'Search error' :
      mode === 'loading' ? 'Searching…' : 'Ready';
  }

  function showFormError(message) {
    if (!message) {
      els.formError.hidden = true;
      els.formError.textContent = '';
      els.zip.classList.remove('invalid');
      return;
    }
    els.formError.textContent = message;
    els.formError.hidden = false;
    els.zip.classList.add('invalid');
  }

  function renderSkeletons(count) {
    var html = '';
    for (var i = 0; i < count; i++) {
      html +=
        '<div class="sk-card" aria-hidden="true">' +
          '<div class="sk sk-media"></div>' +
          '<div class="sk sk-line w40"></div>' +
          '<div class="sk sk-line w70"></div>' +
          '<div class="sk sk-line w55"></div>' +
          '<div class="sk sk-line w40 last"></div>' +
        '</div>';
    }
    els.grid.setAttribute('aria-busy', 'true');
    els.grid.innerHTML = html;
    els.pagination.innerHTML = '';
  }

  function conditionChip(condition) {
    if (condition === 'new') return '<span class="car-chip is-new">New</span>';
    if (condition === 'cpo') return '<span class="car-chip is-cpo">Certified</span>';
    return '<span class="car-chip is-used">Used</span>';
  }

  function cardHtml(car) {
    var title = [car.year, car.make, car.model].filter(Boolean).join(' ');
    var trim = car.trim ? ' <span>' + esc(car.trim) + '</span>' : '';
    var price = typeof car.price === 'number' && car.price > 0 ? usd.format(car.price) : 'See price';
    var miles = typeof car.miles === 'number' ? num.format(car.miles) + ' mi' : '';
    var specs = [car.fuel, car.transmission, car.drivetrain].filter(Boolean).join(' · ');
    var place = [car.city, car.state].filter(Boolean).join(', ');
    if (place && car.zip) place += ' ' + car.zip;
    var initial = (car.make || '?').charAt(0).toUpperCase();

    var media =
      '<div class="car-media' + (car.image ? '' : ' no-img') + '">' +
        '<div class="car-ph">' +
          '<span class="car-ph-mark">' + esc(initial) + '</span>' +
          '<small>No photo</small>' +
        '</div>' +
        (car.image
          ? '<img class="car-img" src="' + esc(car.image) + '" alt="' + esc(title + ' ' + (car.trim || '')) + '" loading="lazy" referrerpolicy="no-referrer">'
          : '') +
        conditionChip(car.condition) +
      '</div>';

    var actions = '';
    if (car.vdp) {
      actions += '<a class="car-link" href="' + esc(car.vdp) + '" target="_blank" rel="noopener noreferrer">View listing <span aria-hidden="true">↗</span></a>';
    }
    if (car.carfax) {
      actions += '<a class="car-link" href="' + esc(car.carfax) + '" target="_blank" rel="noopener noreferrer">CARFAX <span aria-hidden="true">↗</span></a>';
    }
    if (!actions) {
      actions = '<span class="car-link muted">Sample listing</span>';
    }

    return (
      '<article class="car-card">' +
        media +
        '<div class="car-body">' +
          '<div class="car-top">' +
            '<span class="car-price">' + esc(price) + '</span>' +
            '<span class="car-miles">' + esc(miles) + '</span>' +
          '</div>' +
          '<h3 class="car-title">' + esc(title) + trim + '</h3>' +
          '<p class="car-specs">' + esc(specs || 'See listing for details') + '</p>' +
          '<div class="car-dealer">' +
            '<strong>' + esc(car.dealer || 'Dealer') + '</strong>' +
            '<span>' + esc(place || 'Location in listing') + '</span>' +
          '</div>' +
          '<div class="car-actions">' + actions + '</div>' +
        '</div>' +
      '</article>'
    );
  }

  function renderResults(data) {
    state.total = typeof data.total === 'number' ? data.total : null;
    state.page = data.page || state.filters.page;
    state.limit = data.limit || 20;

    var isDemo = data.source === 'demo';
    els.demoBanner.hidden = !isDemo;
    setSource(isDemo ? 'demo' : 'live');

    var listings = Array.isArray(data.listings) ? data.listings : [];
    var near = 'within ' + state.filters.radius + ' miles of ' + state.filters.zip;

    if (state.total != null) {
      els.resultsTitle.textContent = num.format(state.total) + ' ' + (state.total === 1 ? 'car' : 'cars') + ' found';
    } else {
      els.resultsTitle.textContent = 'Cars ' + near;
    }

    var totalPages =
      state.total != null ? Math.max(1, Math.ceil(state.total / state.limit)) : null;
    var metaParts = ['Near ' + state.filters.zip + ' · ' + state.filters.radius + ' miles'];
    if (totalPages != null) metaParts.push('Page ' + state.page + ' of ' + totalPages);
    else if (state.page > 1) metaParts.push('Page ' + state.page);
    metaParts.push(isDemo ? 'Sample data' : 'Live dealer inventory');
    els.resultsMeta.textContent = metaParts.join(' · ');

    if (!listings.length) {
      els.grid.setAttribute('aria-busy', 'false');
      els.grid.innerHTML =
        '<div class="state-card">' +
          '<h3>No cars match these filters</h3>' +
          '<p>Try a larger distance, a higher budget, or fewer filters.</p>' +
          '<button type="button" class="btn btn-ghost" id="emptyReset">Clear filters</button>' +
        '</div>';
      els.pagination.innerHTML = '';
      var btn = $('#emptyReset');
      if (btn) btn.addEventListener('click', clearFilters);
      return;
    }

    els.grid.setAttribute('aria-busy', 'false');
    els.grid.innerHTML = listings.map(cardHtml).join('');

    // Replace broken photos with the placeholder.
    var imgs = els.grid.querySelectorAll('img.car-img');
    for (var i = 0; i < imgs.length; i++) {
      imgs[i].addEventListener('error', function () {
        var media = this.closest('.car-media');
        if (media) media.classList.add('no-img');
      });
    }

    renderPagination(listings.length);
  }

  function renderPagination(countOnPage) {
    var hasPrev = state.page > 1;
    var totalPages =
      state.total != null ? Math.max(1, Math.ceil(state.total / state.limit)) : null;
    var hasNext =
      totalPages != null
        ? state.page < totalPages
        : countOnPage >= state.limit;

    if (!hasPrev && !hasNext) {
      els.pagination.innerHTML = '';
      return;
    }

    var info = totalPages != null
      ? 'Page ' + state.page + ' of ' + totalPages
      : 'Page ' + state.page;

    els.pagination.innerHTML =
      '<button type="button" class="btn btn-ghost" data-page="' + (state.page - 1) + '"' + (hasPrev ? '' : ' disabled') + '>← Previous</button>' +
      '<span class="page-info">' + esc(info) + '</span>' +
      '<button type="button" class="btn btn-ghost" data-page="' + (state.page + 1) + '"' + (hasNext ? '' : ' disabled') + '>Next →</button>';
  }

  function renderError(message) {
    setSource('error');
    els.demoBanner.hidden = true;
    els.grid.setAttribute('aria-busy', 'false');
    els.pagination.innerHTML = '';
    els.resultsTitle.textContent = 'Search did not complete';
    els.resultsMeta.textContent = '';
    els.grid.innerHTML =
      '<div class="state-card is-error">' +
        '<h3>Could not load inventory</h3>' +
        '<p>' + esc(message || 'Something went wrong. Try again.') + '</p>' +
        '<button type="button" class="btn btn-primary" id="retryBtn">Try again</button>' +
      '</div>';
    var btn = $('#retryBtn');
    if (btn) btn.addEventListener('click', function () { runSearch(state.filters ? state.filters.page : 1); });
  }

  function buildQuery(f) {
    var p = new URLSearchParams();
    p.set('zip', f.zip);
    p.set('radius', f.radius);
    p.set('page', String(f.page));
    p.set('sort', f.sort);
    ['make', 'model', 'body', 'condition', 'fuel', 'yearMin', 'priceMin', 'priceMax', 'milesMax'].forEach(function (k) {
      if (f[k]) p.set(k, f[k]);
    });
    return p.toString();
  }

  function runSearch(page) {
    var f = collectFilters(page);
    if (!/^\d{5}$/.test(f.zip)) {
      showFormError('Enter a 5-digit ZIP code to search near you.');
      els.zip.focus();
      return;
    }
    if (f.priceMin && f.priceMax && Number(f.priceMin) > Number(f.priceMax)) {
      showFormError('The minimum price must be lower than the maximum price.');
      return;
    }
    showFormError('');

    state.filters = f;
    state.hasSearched = true;
    state.loading = true;
    var requestId = ++state.requestId;

    writeUrl(f);
    try { localStorage.setItem('csb:zip', f.zip); } catch (e) { /* private mode */ }

    setSource('loading');
    renderSkeletons(8);
    els.resultsTitle.textContent = 'Searching near ' + f.zip + '…';
    els.resultsMeta.textContent = 'Loading dealer inventory';

    fetch('/api/inventory?' + buildQuery(f), { headers: { Accept: 'application/json' } })
      .then(function (res) {
        return res.json().catch(function () { return null; }).then(function (body) {
          return { ok: res.ok, status: res.status, body: body };
        });
      })
      .then(function (result) {
        if (requestId !== state.requestId) return;
        state.loading = false;
        if (!result.ok) {
          renderError(result.body && result.body.error ? result.body.error : 'The server returned an error (' + result.status + ').');
          return;
        }
        renderResults(result.body || {});
      })
      .catch(function () {
        if (requestId !== state.requestId) return;
        state.loading = false;
        renderError('Could not reach the local server. Make sure it is running, then try again.');
      });
  }

  function clearFilters() {
    var keepZip = els.zip.value;
    var keepRadius = els.radius.value;
    syncInputs(defaultFilters());
    els.zip.value = keepZip;
    els.radius.value = keepRadius;
    runSearch(1);
  }

  // --- Events ---------------------------------------------------------------
  els.searchForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    runSearch(1);
  });

  els.filterForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    runSearch(1);
  });

  els.resetBtn.addEventListener('click', clearFilters);

  els.sort.addEventListener('change', function () {
    if (state.hasSearched || els.zip.value) runSearch(1);
  });

  els.zip.addEventListener('input', function () {
    var clean = digitsOnly(els.zip.value).slice(0, 5);
    if (els.zip.value !== clean) els.zip.value = clean;
    if (els.formError.hidden === false) showFormError('');
  });

  ['priceMin', 'priceMax'].forEach(function (id) {
    els[id].addEventListener('input', function () {
      var clean = digitsOnly(els[id].value).slice(0, 7);
      if (els[id].value !== clean) els[id].value = clean;
    });
  });

  els.pagination.addEventListener('click', function (ev) {
    var btn = ev.target.closest('button[data-page]');
    if (!btn || btn.disabled) return;
    var page = Number(btn.dataset.page);
    if (!Number.isFinite(page) || page < 1) return;
    runSearch(page);
    els.resultsTitle.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // --- Boot -----------------------------------------------------------------
  (function boot() {
    var fromUrl = filtersFromUrl();
    var hasZipInUrl = /^\d{5}$/.test(fromUrl.zip);
    if (!hasZipInUrl) {
      try {
        var saved = localStorage.getItem('csb:zip') || '';
        if (/^\d{5}$/.test(saved)) fromUrl.zip = saved;
      } catch (e) { /* ignore */ }
    }
    syncInputs(fromUrl);

    var p = new URLSearchParams(window.location.search);
    var page = Number(p.get('page'));
    var original = collectFilters(Number.isFinite(page) && page > 1 ? page : 1);

    if (original.zip && original.zip.length === 5 && (hasZipInUrl || state.hasSearched === false)) {
      // Auto-run if a ZIP is known (from the URL or a previous visit).
      runSearch(original.page);
    } else {
      setSource('idle');
      els.resultsMeta.textContent = 'Enter your ZIP code above to start.';
      els.grid.setAttribute('aria-busy', 'false');
      els.grid.innerHTML =
        '<div class="state-card">' +
          '<h3>Start with your ZIP code</h3>' +
          '<p>We will fetch car inventory from dealerships around you. Then use the filters to narrow it down.</p>' +
        '</div>';
    }
  })();
})();
