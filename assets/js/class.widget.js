
class CWidgetTableModuleRME extends CWidget {

	#SHADOW_DOM_RENDER_DELAY = 250;

	#seconds_per_day = 86400;
	#seconds_per_hour = 3600;
	#seconds_per_min = 60;

	#Multiplier = new Map([
		['Y', 1000**8],
		['Z', 1000**7],
		['E', 1000**6],
		['P', 1000**5],
		['T', 1000**4],
		['G', 1000**3],
		['M', 1000**2],
		['K', 1000],
		['B', 1]
	]);

	#sMultiplier = new Map([
		['y', 86400 * 365],
		['M', 86400 * 30],
		['w', 86400 * 7],
		['d', 86400],
		['h', 3600],
		['m', 60],
		['s', 1],
		['ms', 0.001]
	]);

	#menu_selector = '[data-menu]';
	#theme = null;

	#dataset_item = 'item';
	#dataset_host = 'host';
	#dataset_hostgroup = 'hostgroup';

	#selected_hostid = null;
	#selected_hostgroupid = null;
	#selected_items = [];

	#highlightedHostGroupSpans = new Set();

	// Host group overflow popover
	#HG_VISIBLE_THRESHOLD = 1;
	#HG_TRUNCATE_CHARS = 38; // must match HG_TRUNCATE_CHARS in WidgetForm.php
	#hostGroupPopover = null;
	#hostGroupPopoverTd = null;
	#hostGroupPopoverBadge = null;
	#hostGroupTooltip = null;
	#cellHgTooltip = null;
	#hgPopoverPausing = false;
	#hgDelegationSetup = false;
	// Persistent outside-click dismiss. Clicks inside any .filter-popup element
	// are intentionally ignored — those popups don't stopPropagation internally
	// so their clicks would otherwise bubble up and close the popover. The column
	// visibility menu already uses stopPropagation so it never reaches this handler.
	#hostGroupPopoverDismiss = (e) => {
		if (
			this.#hostGroupPopover?.contains(e.target) ||
			e.target.closest('.filter-popup')
		) {
			return;
		}
		this.#closeHostGroupPopover();
	};

	#null_id = '000000';

	#first_td_host_cell = null;
	#first_td_value_cell = null;

	#parent_container;
	#values_table;
	#th;
	#cssStyleMap = new Map();

	#rowsPerPage = 75;
	#currentPage = 1;
	#totalRows = 0;
	#paginationElement;
	#rowsArray = [];
	#visibleRows = [];
	#rowMetadata = new WeakMap();

	#columnData = new Map();
	#activeFilters = new Set();
	#draggableStates = new Map();
	#popupIds = new Set();

	#lastClickedCell = null;
	#clearFiltersClickedWithSelections = false;
	#filterTooltipIds = new Set();
	#filterCheckboxTooltip = null;
	#displayButtonClicked = false;

	#scrollPosition = { top: 0, left: 0 };
	#isUpdatingDisplay = false;
	#isSelectingText = false;
	_currentThead = null;
	_currentTfoot = null;
	_currentWidgetContents = null;
	boundMouseDownRMET = null;
	boundMouseUpRMET = null;
	boundScrollWhileSelecting = null

	#frozenColumns = new Set();
	#colCtxMenu = null;

	#hiddenColumns = new Set();
	#colVisibilityPanel = null;
	#colVisTooltip = null;

	#isUserInitiatedFilterChange = false;

	#lastSortState = null;
	#highlightedCells = new Set();
	#highlightedHostCells = new Set();
	#focusStateToRestore = null;

	#broadcastTimePeriod = false;

	static #hasManualSelection = false;
	static #sessionStorageInitialized = false;
	#sessionKey = null;

	static {
		// This runs once when the class is first loaded
		if (!CWidgetTableModuleRME.#sessionStorageInitialized) {
			CWidgetTableModuleRME.#clearAllWidgetReferences();
			CWidgetTableModuleRME.#sessionStorageInitialized = true;

			// Clear on page unload/navigation
			window.addEventListener('beforeunload', () => {
				CWidgetTableModuleRME.#clearAllWidgetReferences();
			});

			// Also clear on page hide (for mobile/table)
			window.addEventListener('pagehide', () => {
				CWidgetTableModuleRME.#clearAllWidgetReferences();
			});
		}
	}

	static #clearAllWidgetReferences() {
		try {
			const keys = Object.keys(sessionStorage);
			keys.forEach(key => {
				if (key.startsWith('widget_references_')) {
					sessionStorage.removeItem(key);
				}
			});
			CWidgetTableModuleRME.#hasManualSelection = false;
		}
		catch (e) {
			console.error('Failed to clear session storage:', e);
		}
	}

	// ========== Utility Methods (must be defined first) ========== //

	debounce(fn, delay) {
		let timeoutId;
		return (...args) => {
			clearTimeout(timeoutId);
			timeoutId = setTimeout(() => fn(...args), delay);
		};
	}

	handleMouseDownRMET(e, element) {
		// Only activate for text selection on sticky elements
		if (e.target.closest('th') || e.target.closest('td')) {
			this.#isSelectingText = true;
			const widgetContents = this._container?.querySelector('.dashboard-grid-widget-contents');
			if (widgetContents) {
				this.#scrollPosition.top = widgetContents.scrollTop;
				this.#scrollPosition.left = widgetContents.scrollLeft;
			}
		}
	}

	handleMouseUpRMET() {
		if (this.#isSelectingText) {
			this.#isSelectingText = false;
		}
	}

	handleScrollWhileSelecting(e) {
		if (this.#isSelectingText) {
			e.preventDefault();
			e.stopPropagation();
			// Restore scroll position
			if (this._container) {
				const widgetContents = this._container.querySelector('.dashboard-grid-widget-contents');
				if (widgetContents) {
					widgetContents.scrollTop = this. #scrollPosition.top;
					widgetContents.scrollLeft = this.#scrollPosition.left;
				}
			}
		}
	}

	#setupStickyHeaderFooterSelection() {
		const widgetContents = this._container?.querySelector('.dashboard-grid-widget-contents');
		if (!widgetContents) return;

		// Clean up any existing listeners first (important for refresh cycles)
		this.#cleanupStickyHeaderFooterSelection();

		// Bind handlers once and store them
		if (!this.boundMouseDownRMET) {
			this.boundMouseDownRMET = this.handleMouseDownRMET.bind(this);
			this.boundMouseUpRMET = this.handleMouseUpRMET.bind(this);
			this.boundScrollWhileSelecting = this.handleScrollWhileSelecting.bind(this);
		}

		// Setup for thead (new DOM element each refresh)
		const thead = this.#values_table?.querySelector('thead');
		if (thead) {
			thead.addEventListener('mousedown', this.boundMouseDownRMET);
			// Store reference for cleanup
			this._currentThead = thead;
		}

		// Setup for tfoot (new DOM element each refresh)
		const tfoot = this.#values_table?.querySelector('tfoot');
		if (tfoot) {
			tfoot.addEventListener('mousedown', this.boundMouseDownRMET);
			// Store reference for cleanup
			this._currentTfoot = tfoot;
		}

		// Setup document mouseup (persists across refreshes)
		document.addEventListener('mouseup', this.boundMouseUpRMET);

		// Setup scroll prevention (widgetContents persists)
		widgetContents.addEventListener('scroll', this.boundScrollWhileSelecting, { passive: false });

		// Store reference for cleanup
		this._currentWidgetContents = widgetContents;
	}

	#cleanupStickyHeaderFooterSelection() {
		if (!this.boundMouseDownRMET) return;

		// Clean up stored references to old DOM elements
		if (this._currentThead) {
			this._currentThead.removeEventListener('mousedown', this.boundMouseDownRMET);
			this._currentThead = null;
		}

		if (this._currentTfoot) {
			this._currentTfoot.removeEventListener('mousedown', this.boundMouseDownRMET);
			this._currentTfoot = null;
		}

		if (this._currentWidgetContents) {
			this._currentWidgetContents.removeEventListener('scroll', this.boundScrollWhileSelecting);
			this._currentWidgetContents = null;
		}

		// Document listener always needs cleanup
		document.removeEventListener('mouseup', this.boundMouseUpRMET);

		this.#isSelectingText = false;
	}

	getTheme() {
		this.#theme = jQuery('html').attr('theme');
		switch(this.#theme) {
			case 'dark-theme':
			case 'hc-dark':
				this.host_bg_color = '#67351d';
				this.bg_color = '#2f280a';
				this.font_color = '#f2f2f2';
				break;
			case 'blue-theme':
			case 'hc-light':
				this.host_bg_color = '#f7ae3e';
				this.bg_color = '#fcf7c2';
				this.font_color = '#1f2c33';
				break;
		}
	}

	_isNumeric(x) {
		return !isNaN(parseFloat(x)) && isFinite(x);
	}

	_isDoubleSpanColumn(td) {
		if (!td) return false;
		return (this._isBarGauge(td) || this._isSparkLine(td));
	}

	_isBarGauge(td) {
		return td.querySelector('z-bar-gauge');
	}

	_isSparkLine(td) {
		return td.querySelector('z-sparkline');
	}

	runwhenSpinnerIsGone (callback) {
		const checkInterval = setInterval(() => {
			if (document.querySelector('.is-loading') === null) {
				clearInterval(checkInterval);
				callback();
			}
		}, 100);
	}

	// ========== Private Helper Methods ========== //

	#broadcast(id_type, id_types, id) {
		if (this.#broadcastTimePeriod) {
			this.broadcast({
				[id_type]: [id],
				[id_types]: [id],
				[CWidgetsData.DATA_TYPE_TIME_PERIOD]: this.#broadcastTimePeriod
			});
		}
		else {
			this.broadcast({
				[id_type]: [id],
				[id_types]: [id]
			});
		}
	}

	#clearDataStructures() {
		this.#rowsArray = [];
		this.#visibleRows = [];
		this.#rowMetadata = new WeakMap();
		this.#cssStyleMap = new Map();
		this.#columnData.clear();
		this.#activeFilters.clear();
		this.#totalRows = 0;
		this.#selected_hostgroupid = null;
		this.#highlightedHostGroupSpans.clear();
		this.#closeHostGroupPopover();
		this.#cellHgTooltip?.remove();
		this.#cellHgTooltip = null;
	}

	#saveScrollPosition() {
		if (this._contents) {
			this.#scrollPosition = {
				top: this._contents.scrollTop,
				left: this._contents.scrollLeft
			};
		}
	}

	#handleScroll = () => {
		// Don't save scroll position if we're in the middle of updating
		if (!this.#isUpdatingDisplay) {
			this.#saveScrollPosition();
		}
	}

	#setupScrollTracking() {
		if (this._contents) {
			// Remove any existing listener first
			this._contents.removeEventListener('scroll', this.#handleScroll);

			// Add scroll event listener
			this._contents.addEventListener('scroll', this.#handleScroll);
		}
	}

	#cleanupScrollTracking() {
		if (this._contents) {
			this._contents.removeEventListener('scroll', this.#handleScroll);
		}
	}

	#removePaginationControls() {
		const paginationElements = this.#parent_container
			? this.#parent_container.querySelectorAll('.pagination-controls')
			: [];

		paginationElements.forEach(element => {
			element.remove();
		});

		// Also remove standalone hide-button-container (we'll recreate it if needed)
		const hideContainer = this.#parent_container?.querySelector('.hide-button-container');
		if (hideContainer) {
			hideContainer.remove();
		}
	}

	#displayPaginationControls() {
		this.#paginationElement = document.createElement('div');
		this.#paginationElement.classList.add('pagination-controls');

		const allButtons = ['<<', '<', '>', '>>'];
		const beforeInfo = allButtons.slice(0, 2);
		const afterInfo = allButtons.slice(2);

		const createButton = (label) => {
			const button = document.createElement('button');
			button.textContent = label;

			let ariaLabel = '';
			switch(label) {
				case '<<':
					ariaLabel = 'Go to first page';
					break;
				case '<':
					ariaLabel = 'Go to previous page';
					break;
				case '>':
					ariaLabel = 'Go to next page';
					break;
				case '>>':
					ariaLabel = 'Go to last page';
					break;
			}

			button.title = ariaLabel;
			button.setAttribute('aria-label', ariaLabel);

			button.addEventListener('click', () => this.#handlePaginationClick(label));
			return button;
		};

		beforeInfo.forEach(label => {
			this.#paginationElement.appendChild(createButton(label));
		});

		const pageInfo = document.createElement('span');
		this.#paginationElement.appendChild(pageInfo);
		this.#updatePageInfo(pageInfo);

		afterInfo.forEach(label => {
			this.#paginationElement.appendChild(createButton(label));
		});

		this.#parent_container.appendChild(this.#paginationElement);
	}

	#handlePaginationClick(label) {
		const lastPage = this.#currentPage;

		switch (label) {
			case '<<':
				this.#currentPage = 1;
				break;
			case '<':
				if (this.#currentPage > 1) {
					this.#currentPage--;
				}
				break;
			case '>':
				if (this.#currentPage < Math.ceil(this.#totalRows / this.#rowsPerPage)) {
					this.#currentPage++;
				}
				break;
			case '>>':
				this.#currentPage = Math.ceil(this.#totalRows / this.#rowsPerPage);
				break;
		}

		// Clear last clicked cell when changing pages
		if (lastPage !== this.#currentPage) {
			this.#lastClickedCell = null;
		}

		this.#updateDisplay(true, false, false);
	}

	#updatePageInfo(pageInfoElement) {
		if (!pageInfoElement) return;
		const totalPages = Math.ceil(this.#totalRows / this.#rowsPerPage);
		pageInfoElement.textContent = `Page ${this.#currentPage} of ${totalPages}`;
	}

	#getSetSpans(th) {
		const span = th.querySelector('span#arrow');
		const allArrowSpans = this.#values_table.querySelectorAll('thead tr th span#arrow');
		for (let eachSpan of allArrowSpans) {
			eachSpan.className = 'new-arrow';
		}

		return span;
	}

	#recalculateCanvasSize() {
		const barGauges = this.#values_table.querySelectorAll('tr td z-bar-gauge');
		requestAnimationFrame(() => {
			barGauges.forEach((barGauge) => {
				barGauge._refresh_frame = null;
				barGauge.unregisterEvents();
				barGauge.registerEvents();
			});
		});

	}

	#recalculateSvgSparklines() {
		requestAnimationFrame(() => {
			this.#values_table?.querySelectorAll('z-sparkline').forEach(el => {
				el.attributeChangedCallback('width', null, el.offsetWidth);
			});
		});
	}

	#filterSelectedItems() {
		this.#selected_items = this.#selected_items.filter(selectedItem => {
			return this.#visibleRows.some(rowObj => {
				const menuElements = rowObj.row.querySelectorAll(`td [data-menu]`);
				for (const menuElement of menuElements) {
					const menuData = JSON.parse(menuElement.dataset.menu);
					// The logical or can leave some non-visible rows still broadcasting.
					// This is fine in some scenarios, but then can be confusing in other scenarios
					// Alternative is logical &&, but which way is the right way?
					if (menuData.itemid === selectedItem.item || menuData.name === selectedItem.name) {
						return true;
					}
				}
				return false;
			});
		});
	}

	#processItemIds() {
		if (this.#selected_items.length === 1) {
			const item = this.#selected_items[0];
			try {
				const obj = JSON.parse(item.itemid);
				obj[0].tags = item.tags;
				return JSON.stringify(obj);
			}
			catch {
				return item.itemid;
			}
		}

		const uniqueItems = new Set();

		this.#selected_items.forEach(item => {
			if (typeof item.itemid === 'number') {
				const itemKey = `${item.itemid}-`;
				if (!uniqueItems.has(itemKey)) {
					uniqueItems.add(itemKey);
				}
			}
			else if (typeof item.itemid === 'string' && item.itemid.startsWith('[')) {
				const parsedItems = JSON.parse(item.itemid);
				parsedItems.forEach(parsedItem => {
					const itemKey = `${parsedItem.itemid}-${parsedItem.color}`;
					if (!uniqueItems.has(itemKey)) {
						uniqueItems.add(itemKey);
					}
				});
			}
		});

		const resultArray = Array.from(uniqueItems).map(itemKey => {
			const [itemid, color] = itemKey.split('-');
			return { itemid, color: color || '' };
		});

		return JSON.stringify(resultArray);
	}

	// ========== Filter-related Methods ========== //

	#getStableColumnId(th) {
		if (th.dataset.stableColumnId) {
			return th.dataset.stableColumnId;
		}

		// Use the shared extraction method
		let columnName = this.#extractColumnName(th);

		// Fallback if column name is empty
		if (!columnName) {
			columnName = `column-${th.id || Math.random().toString(36).substr(2, 9)}`;
		}

		// Create a stable ID by sanitizing
		const baseStableId = columnName
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-|-$/g, '');

		// Helper to get base stable ID for any th
		const getBaseStableId = (t) => {
			const name = this.#extractColumnName(t) || `column-${t.id || Math.random().toString(36).substr(2, 9)}`;
			return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
		};

		// Check for duplicates
		const allThsArray = this.allThs;
		const matchingColumns = allThsArray.filter(t => t !== th && getBaseStableId(t) === baseStableId);

		let stableId = baseStableId;

		if (matchingColumns.length > 0) {
			const allMatchingColumns = allThsArray.filter(t => getBaseStableId(t) === baseStableId);
			const position = allMatchingColumns.indexOf(th);
			stableId = `${baseStableId}_pos${position}`;
			console.warn(`Multiple columns found with name "${columnName}", using position-based ID: ${stableId}`);
		}

		th.dataset.stableColumnId = stableId;
		return stableId;
	}

	#initializeColumn(th, columnIndex) {
		const columnId = this.#getStableColumnId(th);

		if (this.#columnData.has(columnId)) {
			return this.#columnData.get(columnId);
		}

		const columnInfo = {
			// Filter state
			filterState: {
				type: 'contains',
				search: '',
				checked: [],
				allSelected: false
			},

			// Column type detection (lazy loaded)
			columnType: null,

			// Sort metadata (lazy loaded)
			sortMetadata: null,

			// References
			th: th,
			columnIndex: columnIndex
		};

		this.#columnData.set(columnId, columnInfo);
		return columnInfo;
	}

	#getColumnData(columnId) {
		return this.#columnData.get(columnId);
	}

	#getFilterState(columnId) {
		const columnData = this.#columnData.get(columnId);
		return columnData?.filterState || null;
	}

	#getColumnType(columnId) {
		const columnData = this.#columnData.get(columnId);
		return columnData?.columnType || 'text';
	}

	#setColumnType(columnId, type) {
		const columnData = this.#columnData.get(columnId);
		if (columnData) {
			columnData.columnType = type;
		}
	}

	#extractColumnName(th) {
		if (!th) return '';

		// Clone the th to avoid modifying the original
		const clonedTh = th.cloneNode(true);

		// Remove filter icon and arrow
		const filterIcon = clonedTh.querySelector('.filter-icon');
		const arrow = clonedTh.querySelector('#arrow');
		if (filterIcon) filterIcon.remove();
		if (arrow) arrow.remove();

		// Check if there is a span with title attribute (tooltip)
		const spanWithTitle = clonedTh.querySelector('span[title]');
		if (spanWithTitle) {
			return spanWithTitle.getAttribute('title').trim();
		}

		// Fall back to text content
		return clonedTh.textContent.trim();
	}

	#cacheRowMetadata(row) {
		const cells = row.querySelectorAll('td');
		const cellsByColumn = new Map();
		const menuCells = [];
		let isReset = false;
		let isFooter = false;
		let currentColumnId = 0;

		cells.forEach(cell => {
			// Cache by column
			cellsByColumn.set(currentColumnId, cell);

			// Check for menu data
			const element = cell.querySelector(this.#menu_selector);
			if (element?.dataset.menu) {
				try {
					const dataset = JSON.parse(element.dataset.menu);
					const prevTd = cell.previousElementSibling;
					const isNumericCellOfDoubleSpan = prevTd && this._isDoubleSpanColumn(prevTd);

					menuCells.push({
						td: cell,
						dataset: dataset,
						isNumericCellOfDoubleSpan: isNumericCellOfDoubleSpan,
						barGaugeTd: isNumericCellOfDoubleSpan ? prevTd: null
					});

				}
				catch (error) {
					console.error('Failed to parse menu data:', error);
				}
			}

			// Check row type markers
			if (cell.querySelector('[reset-row]')) {
				isReset = true;
			}
			if (cell.hasAttribute('footer-row')) {
				isFooter = true;
			}

			const colspan = cell.hasAttribute('colspan') ? parseInt(cell.getAttribute('colspan')) : 1;
			currentColumnId += colspan;
		});

		this.#rowMetadata.set(row, {
			cellsByColumn,
			menuCells,
			isReset,
			isFooter
		});
	}

	#getCellByColumnId(row, targetColumnId) {
		const metadata = this.#rowMetadata.get(row);
		return metadata?.cellsByColumn.get(targetColumnId) || null;
	}

	#getMenuCells(row) {
		const metadata = this.#rowMetadata.get(row);
		return metadata?.menuCells || [];
	}

	#isResetRow(row) {
		const metadata = this.#rowMetadata.get(row);
		return metadata?.isReset || false;
	}

	#isFooterRow(row) {
		const metadata = this.#rowMetadata.get(row);
		return metadata?.isFooter || false;
	}

	#extractCellValue(td, options = {}) {
		const { parseNumeric = false } = options;

		// Check for hintbox content first (numeric value)
		const hintboxContent = (td.getAttribute('data-hintbox-html') ?? td.getAttribute('data-hintbox-contents'));
		if (hintboxContent) {
			const match = hintboxContent.match(/<div class="hintbox-wrap">(.*?)<\/div>/);
			if (match && match[1]) {
				const value = match[1].trim();
				if (parseNumeric) {
					const numericValue = parseFloat(value);
					return isNaN(numericValue) ? null : numericValue;
				}
				return value;
			}
		}

		// Fall back to text content
		if (parseNumeric) {
			return null; // Or handle text content parsing if needed
		}
		return td.textContent.trim();
	}

	#detectColumnType(valuesArray) {
		const isNumeric = val => /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(val.trim());
		const isIPv4 = val => /^(\d{1,3}\.){3}\d{1,3}$/.test(val.trim());

		const allNumeric = valuesArray.every(isNumeric);
		const allIP = valuesArray.every(isIPv4);

		if (allNumeric) return 'numeric';
		if (allIP) return 'ip';
		return 'text';
	}

	#sortFilterValues(valuesArray, columnType) {
		const isNumeric = val => /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(val.trim());

		const ipToNum = ip => {
			const octets = ip.trim().split('.');
			if (octets.length !== 4) return NaN;
			const nums = octets.map(octet => parseInt(octet, 10));
			if (nums.some(num => isNaN(num) || num < 0 || num > 255)) return NaN;
			return (nums[0] * 256 ** 3) + (nums[1] * 256 ** 2) + (nums[2] * 256) + nums[3];
		};

		if (columnType === 'numeric') {
			return valuesArray.sort((a, b) => parseFloat(a) - parseFloat(b));
		}
		else if (columnType === 'ip') {
			return valuesArray.sort((a, b) => ipToNum(a) - ipToNum(b));
		}
		else {
			// Mixed content: prioritize numbers, then IPs, then text
			return valuesArray.sort((a, b) => {
				const getTypeRank = v => isNumeric(v) ? 0 : /^(\d{1,3}\.){3}\d{1,3}$/.test(v) ? 1 : 2;
				const rankA = getTypeRank(a);
				const rankB = getTypeRank(b);
				if (rankA !== rankB) return rankA - rankB;
				if (rankA === 0) return parseFloat(a) - parseFloat(b);
				if (rankA === 1) return ipToNum(a) - ipToNum(b);
				return a.localeCompare(b);
			});
		}
	}

	#matchesFilter(text, searchValue, filterMode, caseSensitive = false, columnType = 'text') {
		if (searchValue === '' || searchValue === null || searchValue === undefined) {
			return true;
		}

		text = text.trim();
		searchValue = searchValue.trim();

		// Handle numeric filters
		if (columnType === 'numeric') {
			const numValue = parseFloat(text);
			if (isNaN(numValue)) return false;

			switch (filterMode) {
				case 'equals': {
					const target = parseFloat(searchValue);
					return !isNaN(target) && numValue === target;
				}
				case 'not equals': {
					const target = parseFloat(searchValue);
					return !isNaN(target) && numValue !== target;
				}
				case 'greater than': {
					const target = parseFloat(searchValue);
					return !isNaN(target) && numValue > target;
				}
				case 'less than': {
					const target = parseFloat(searchValue);
					return !isNaN(target) && numValue < target;
				}
				case 'greater or equal': {
					const target = parseFloat(searchValue);
					return !isNaN(target) && numValue >= target;
				}
				case 'less or equal': {
					const target = parseFloat(searchValue);
					return !isNaN(target) && numValue <= target;
				}
				case 'range': {
					// Support formats: "10-20", "10:20", "10 20"
					const rangeParts = searchValue.split(/[-:\s]+/);
					if (rangeParts.length === 2) {
						const min = parseFloat(rangeParts[0]);
						const max = parseFloat(rangeParts[1]);
						if (!isNaN(min) && !isNaN(max)) {
							return numValue >= min && numValue <= max;
						}
					}
					return false;
				}
				case 'regex': {
					try {
						const regex = new RegExp(searchValue, caseSensitive ? '' : 'i');
						this.invalidRegex = false;
						return regex.test(text);
					}
					catch (error) {
						this.invalidRegex = true;
						this.invalidRegexError = error.message;
						return false;
					}
				}
				default:
					return false;
			}
		}

		// Handle IP and text filters
		if (!caseSensitive) {
			text = text.toLowerCase();
			searchValue = searchValue.toLowerCase();
		}

		switch (filterMode) {
			case 'boolean': {
				if (searchValue === '') return false;
				const tokenize = expr => {
					const tokens = [];
					const regex = /"([^"\\]*(?:\\.[^"\\]*)*)"|'([^'\\]*(?:\\.[^'\\]*)*)'|(\bAND\b|\bOR\b|\bNOT\b)|([()])|([^()\s]+)/gi;
					let match;
					while ((match = regex.exec(expr)) !== null) {
						if (match[1] !== undefined) tokens.push(match[1]);
						else if (match[2] !== undefined) tokens.push(match[2]);
						else if (match[3] !== undefined) tokens.push(match[3].toUpperCase());
						else if (match[4] !== undefined) tokens.push(match[4]);
						else if (match[5] !== undefined) tokens.push(match[5]);
					}
					return tokens;
				};

				const parseExpression = tokens => {
					const parseTerm = () => {
						let node = parseFactor();
						while (tokens[0] === 'AND') {
							tokens.shift();
							node = { op: 'AND', left: node, right: parseFactor() };
						}
						return node;
					};

					const parseFactor = () => {
						const tok = tokens.shift();
						if (tok === '(') {
							const node = parseExpression(tokens);
							if (tokens[0] === ')') tokens.shift();
							return node;
						}
						if (tok === 'NOT') {
							return { op: 'NOT', value: parseFactor() };
						}
						return tok;
					};

					let node = parseTerm();
					while (tokens[0] === 'OR') {
						tokens.shift();
						node = { op: 'OR', left: node, right: parseTerm() };
					}
					return node;
				};

				const evaluateNode = (node, text) => {
					if (node === undefined || (typeof node === 'object' && node.op === undefined)) {
						return false;
					}

					if (typeof node === 'string') {
						const term = caseSensitive ? node : node.toLowerCase();
						const isRegex = term.startsWith('^') || term.endsWith('$') || /[.*+?()[\]|]/.test(term);
						try {
							return isRegex
								? new RegExp(term, caseSensitive ? '' : 'i').test(text)
								: text.includes(term);
						}
						catch {
							return false;
						}
					}
					switch (node.op) {
						case 'AND': return evaluateNode(node.left, text) && evaluateNode(node.right, text);
						case 'OR':  return evaluateNode(node.left, text) || evaluateNode(node.right, text);
						case 'NOT': return !evaluateNode(node.value, text);
					}

					return false;
				};

				try {
					const tokens = tokenize(searchValue);
					const ast = parseExpression(tokens);
					return evaluateNode(ast, text);
				}
				catch (e) {
					console.error('Boolean filter parse error:', e);
					return false;
				}
			}
			case 'equals':
				return text === searchValue;
			case 'not equals':
				return text !== searchValue;
			case 'starts with':
			case 'startswith':
				return text.startsWith(searchValue);
			case 'ends with':
			case 'endswith':
				return text.endsWith(searchValue);
			case 'wildcard':
				try {
					const escaped = searchValue.replace(/[-[\]{}()+?.\\^$|]/g, '\\$&');
					const pattern = escaped.replace(/\*/g, '.*').replace(/\?/g, '.');
					const regex = new RegExp(`^.*${pattern}.*$`, caseSensitive ? '' : 'i');
					return regex.test(text);
				}
				catch {
					return false;
				}
			case 'does not contain':
				return !text.includes(searchValue);
			case 'regex':
				try {
					const regex = new RegExp(searchValue, caseSensitive ? '' : 'i');
					this.invalidRegex = false;
					return regex.test(text);
				}
				catch (error) {
					this.invalidRegex = true;
					this.invalidRegexError = error.message;
					return false;
				}
			case 'contains':
			default:
				return text.includes(searchValue);
		}
	}

	#getPossibleValuesForColumn(columnId) {
		// Calculate what rows WOULD be visible if this column had no filter
		const otherActiveFilters = Array.from(this.#activeFilters).filter(id => id !== columnId);

		const potentiallyVisibleRows = this.#rowsArray.filter(rowObj => {
			const tr = rowObj.row;
			const isResetRow = this.#isResetRow(tr);
			const isFooterRow = this.#isFooterRow(tr);

			if (isResetRow || isFooterRow) return true;

			// Check all OTHER active filters (not this column)
			for (const otherColumnId of otherActiveFilters) {
				if (this.#hiddenColumns.has(otherColumnId)) return true;

				const otherFilterState = this.#getFilterState(otherColumnId);
				const otherColumnType = this.#getColumnType(otherColumnId);
				if (!otherFilterState) continue;

				const otherTh = this.allThs.find(t => this.#getStableColumnId(t) === otherColumnId);
				if (!otherTh) continue; // Column no longer exists

				const otherColumnIndex = parseInt(otherTh.id);
				const td = this.#getCellByColumnId(tr, otherColumnIndex);

				if (!td) return false;

				const text = this.#extractCellValue(td).toLowerCase();
				const checkedValues = otherFilterState.checked || [];
				const searchValue = (otherFilterState.search || '').trim().toLowerCase();
				const filterMode = otherFilterState.type || 'contains';

				let matchesOtherColumn = true;

				if (checkedValues.length > 0) {
					matchesOtherColumn = checkedValues.includes(text);
				}
				else if (searchValue !== '') {
					matchesOtherColumn = this.#matchesFilter(text, searchValue, filterMode, false, otherColumnType);
				}

				if (!matchesOtherColumn) return false;
			}

			return true;
		});

		const th = this.allThs.find(t => this.#getStableColumnId(t) === columnId);

		if (!th) return []; // Column no longer exists

		const columnIndex = parseInt(th.id);

		// Collect values from potentially visible rows
		const visibleValues = new Set();

		potentiallyVisibleRows.forEach(rowObj => {
			const tr = rowObj.row;
			if (this.#isResetRow(tr) || this.#isFooterRow(tr)) return;

			const td = this.#getCellByColumnId(tr, columnIndex);
			if (td) {
				const value = this.#extractCellValue(td);
				if (value) visibleValues.add(value);
			}
		});

		const visibleValuesArray = Array.from(visibleValues);
		const columnType = this.#getColumnType(columnId) || 'text';
		return this.#sortFilterValues(visibleValuesArray, columnType);
	}

	#showCustomAlert(message, title = 'Alert') {
		// Create backdrop
		const backdrop = document.createElement('div');
		backdrop.className = 'custom-alert-backdrop';

		// Create alert box
		const alertBox = document.createElement('div');
		alertBox.className = 'custom-alert-box';

		// Create title
		const alertTitle = document.createElement('div');
		alertTitle.className = 'custom-alert-title';
		alertTitle.textContent = title;

		// Create message
		const alertMessage = document.createElement('div');
		alertMessage.className = 'custom-alert-msg';
		alertMessage.textContent = message;

		// Create OK button
		const okButton = document.createElement('button');
		okButton.className = 'custom-alert-okbtn';
		okButton.textContent = 'OK';

		okButton.addEventListener('click', (e) => {
			e.stopPropagation();
			e.preventDefault();
			document.body.removeChild(backdrop);
		});

		// Assemble alert box
		alertBox.appendChild(alertTitle);
		alertBox.appendChild(alertMessage);
		alertBox.appendChild(okButton);
		backdrop.appendChild(alertBox);

		// Add to body
		document.body.appendChild(backdrop);

		// Close on backdrop click
		backdrop.addEventListener('click', (e) => {
			if (e.target === backdrop) {
				e.stopPropagation();
				document.body.removeChild(backdrop);
			}
		});

		// Close on ESC key
		const escHandler = (e) => {
			if (e.key === 'Escape') {
				if (document.body.contains(backdrop)) {
					document.body.removeChild(backdrop);
				}
				document.removeEventListener('keydown', escHandler);
			}
		};
		document.addEventListener('keydown', escHandler);

		// Auto-focus the OK button
		setTimeout(() => okButton.focus(), 100);
	}

	#calculatePopupWidth(sortedValues) {
		// Sample values
		const sampleSize = 100;
		const valuesToCheck = sortedValues.length > sampleSize
			? [
				...sortedValues.slice(0, sampleSize / 2), // First 50
				...sortedValues.slice(-sampleSize / 2)    //  Last 50
			]
			: sortedValues;

		const tempSpan = document.createElement('span');
		tempSpan.className = 'filter-popup-width-calc';
		document.body.appendChild(tempSpan);

		let maxWidth = 0;
		for (const value of valuesToCheck) {
			tempSpan.textContent = value;
			maxWidth = Math.max(maxWidth, tempSpan.offsetWidth);
		}
		document.body.removeChild(tempSpan);

		return Math.min(Math.max(maxWidth + 150, 400), 600);
	}

	#createHelpTooltip(helpIcon, helpText) {
		const tooltipId = `${this._widgetid}-filter-tooltip-${Math.random().toString(36).substr(2, 9)}`;
		const tooltip = document.createElement('div');
		tooltip.id = tooltipId;
		tooltip.className = 'filter-tooltip';
		tooltip.textContent = helpText;
		document.body.appendChild(tooltip);

		this.#filterTooltipIds.add(tooltipId);

		helpIcon.addEventListener('mouseover', (e) => {
			const rect = helpIcon.getBoundingClientRect();
			tooltip.style.left = `${rect.left + window.scrollX + rect.width + 10}px`;
			tooltip.style.top = `${rect.top + window.scrollY + 15}px`;
			tooltip.style.display = 'block';
		});

		helpIcon.addEventListener('mouseout', () => {
			tooltip.style.display = 'none';
		});
	}

	#createWarningIcon() {
		const warningSvg = `
			<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none">
				<path d="M12 3C12.3 3 12.6 3.15 12.78 3.44L21.53 18.61C21.95 19.33 21.4 20.25 20.53 20.25H3.47C2.6 20.25 2.05 19.33 2.47 18.61L11.22 3.44C11.4 3.15 11.7 3 12 3Z" fill="#fef08a" stroke="#eab308" stroke-width="1.25"/>
				<circle cx="12" cy="16" r="1.25" fill="#92400e"/>
				<rect x="11.25" y="9" width="1.5" height="4.5" rx="0.75" fill="#92400e"/>
			</svg>
		`;

		const warningIcon = document.createElement('span');
		const warningIconText = 'Checkbox selections will take precedence over text entered in the search box after clicking "Apply" button';
		warningIcon.className = 'filter-warning-icon';
		warningIcon.setAttribute('tabindex', '0');
		warningIcon.setAttribute('aria-label', warningIconText);
		warningIcon.setAttribute('role', 'button');
		warningIcon.innerHTML = warningSvg;

		// Warning tooltip with widget-specific ID
		const tooltip = document.createElement('div');
		const tooltipId = `${this._widgetid}-warning-tooltip-${Math.random().toString(36).substr(2, 9)}`;
		tooltip.id = tooltipId;
		tooltip.className = 'warning-tooltip';
		tooltip.textContent = warningIconText;
		document.body.appendChild(tooltip);

		this.#filterTooltipIds.add(tooltipId);

		warningIcon.addEventListener('mouseenter', (e) => {
			const rect = warningIcon.getBoundingClientRect();
			tooltip.style.top = `${rect.top - rect.height - 8}px`;
			tooltip.style.left = `${rect.left + rect.width / 2}px`;
			tooltip.style.transform = 'translateX(-50%)';
			tooltip.style.display = 'block';
		});

		warningIcon.addEventListener('mouseleave', () => {
			tooltip.style.display = 'none';
		});

		return warningIcon;
	}

	#createCheckboxContainer() {
		const scrollContainer = document.createElement('div');
		scrollContainer.className = 'filter-popup-scroll-container';
		scrollContainer.tabIndex = 0;

		const spacer = document.createElement('div');
		spacer.style.position = 'relative';

		const checkboxContainer = document.createElement('div');
		checkboxContainer.className = 'filter-popup-checkboxes';

		spacer.appendChild(checkboxContainer);
		scrollContainer.appendChild(spacer);

		return { scrollContainer, checkboxContainer, spacer };
	}

	#createPopupFooter(columnId) {
		const footer = document.createElement('div');
		footer.className = 'filter-popup-footer';

		const sectionContainer = document.createElement('div');
		sectionContainer.className = 'section-container';

		const summary = document.createElement('div');
		summary.className = 'summary';
		summary.textContent = '0 selected';
		sectionContainer.appendChild(summary);

		const toggleRow = document.createElement('div');
		toggleRow.className = 'toggle-row';

		const toggleButton = document.createElement('button');
		toggleButton.textContent = 'Select All';
		toggleButton.className = 'select';
		toggleButton.type = 'button';
		let tbText = 'Click to select/un-select all checkboxes above';
		toggleButton.title = tbText;
		toggleButton.setAttribute('aria-label', tbText);
		toggleRow.appendChild(toggleButton);

		sectionContainer.appendChild(toggleRow);
		footer.appendChild(sectionContainer);

		const gap = document.createElement('div');
		gap.style.height = '2px';
		footer.appendChild(gap);

		const buttonsRow = document.createElement('div');
		buttonsRow.className = 'buttons-row';

		const applyButton = document.createElement('button');
		applyButton.textContent = 'Apply';
		applyButton.type = 'button';
		let abText = 'Applies the selected filter and updates the table display';
		applyButton.title = abText;
		applyButton.setAttribute('aria-label', abText);

		const resetButton = document.createElement('button');
		resetButton.textContent = 'Cancel';
		resetButton.className = 'cancel';
		resetButton.type = 'button';
		let rbText = 'Cancels any changes and closes the filter popup';
		resetButton.title = rbText;
		resetButton.setAttribute('aria-label', rbText);

		const clearFiltersButton = document.createElement('button');
		clearFiltersButton.textContent = 'Clear Filters';
		clearFiltersButton.className = 'clear-filters';
		clearFiltersButton.type = 'button';
		let cfbText = 'Clears all filters but does not close the popup. You must then click the \'Apply\' button to update the table display';
		clearFiltersButton.title = cfbText;
		clearFiltersButton.setAttribute('aria-label', cfbText);

		const warningIcon = this.#createWarningIcon();

		buttonsRow.appendChild(applyButton);
		buttonsRow.appendChild(resetButton);
		buttonsRow.appendChild(clearFiltersButton);
		buttonsRow.appendChild(warningIcon);
		footer.appendChild(buttonsRow);

		// Cancel button handler
		resetButton.addEventListener('click', (e) => {
			e.stopPropagation();
			e.preventDefault();

			const popup = document.getElementById(`${this.#values_table.id}-${this._widgetid}-popup-${columnId}`);

			if (popup) {
				this.#resetPopupToInitialState(popup);
				popup.style.display = 'none';

				// Return focus to the filter icon that opened this popup
				if (popup._triggerElement) {
					popup._triggerElement.setAttribute('aria-expanded', 'false');
					popup._triggerElement.focus();
				}
			}

			this._resumeUpdating();
		});

		return { footer, summary, toggleButton, applyButton, resetButton, clearFiltersButton, warningIcon };
	}

	#createDropdownList(options, button, hiddenInput) {
		const filterList = document.createElement('ul');
		filterList.className = 'list';
		filterList.style.display = 'none';
		filterList.tabIndex = -1;
		filterList.setAttribute('role', 'listbox');
		let currentIndex = -1;

		options.forEach((opt, i) => {
			const li = document.createElement('li');
			li.textContent = opt.label;
			li.dataset.value = opt.value;
			li.dataset.label = opt.label;
			li.setAttribute('role', 'option');

			const helpIcon = document.createElement('span');
			helpIcon.className = 'help-icon';
			helpIcon.textContent = '?';
			helpIcon.dataset.help = opt.help;
			li.appendChild(helpIcon);

			// Add click handler for selecting the option
			li.addEventListener('click', (e) => {
				e.stopPropagation();
				hiddenInput.value = opt.value;
				button.textContent = opt.label;
				closeList();

				// Trigger UI update for top/bottom n filters
				const changeEvent = new Event('filterTypeChanged', { bubbles: true });
				changeEvent.filterType = opt.value;
				hiddenInput.dispatchEvent(changeEvent);
			});

			// Mouse hover to focus item
			li.addEventListener('mouseenter', () => focusItem(i));
			filterList.appendChild(li);

			// Help tooltip
			this.#createHelpTooltip(helpIcon, opt.help);
		});

		// Accessibility attributes
		button.setAttribute('aria-haspopup', 'listbox');
		button.setAttribute('aria-expanded', 'false');

		// Helper functions
		const openList = () => {
			filterList.style.display = 'block';
			button.setAttribute('aria-expanded', 'true');
			filterList.focus();
		};

		const closeList = () => {
			filterList.style.display = 'none';
			button.setAttribute('aria-expanded', 'false');
			currentIndex = -1;
			filterList.querySelectorAll('li').forEach(li => li.classList.remove('focused'));
		};

		const focusItem = (index) => {
			const items = filterList.querySelectorAll('li');
			if (items.length === 0) return;

			items.forEach(li => li.classList.remove('focused'));

			if (index >= 0 && index < items.length) {
				currentIndex = index;
				items[currentIndex].classList.add('focused');
				items[currentIndex].scrollIntoView({ block: 'nearest' });
			}
		}

		// Button click toggle
		button.addEventListener('click', (e) => {
			e.stopPropagation();
			e.preventDefault();

			if (filterList.style.display === 'none') {
				openList();
				focusItem(0);
			}
			else {
				closeList();
			}
		});

		// Button keyboard navigation
		button.addEventListener('keydown', (e) => {
			const items = filterList.querySelectorAll('li');
			switch (e.key) {
				case ' ':
				case 'Enter':
					e.preventDefault();
					if (filterList.style.display === 'none') {
						openList();
						focusItem(0);
					}
					else {
						closeList();
					}
					break;
				case 'ArrowDown':
					e.preventDefault();
					openList();
					focusItem(0);
					break;
				case 'ArrowUp':
					e.preventDefault();
					openList();
					focusItem(items.length - 1);
					break;
				case 'Escape':
					e.preventDefault();
					closeList();
					break;
			}
		});

		// List keyboard navigation
		filterList.addEventListener('keydown', (e) => {
			const items = filterList.querySelectorAll('li');
			if (items.length === 0) return;

			switch (e.key) {
				case 'ArrowDown':
					e.preventDefault();
					focusItem((currentIndex + 1) % items.length);
					break;
				case 'ArrowUp':
					e.preventDefault();
					focusItem((currentIndex - 1 + items.length) % items.length);
					break;
				case 'Enter':
				case ' ':
					e.preventDefault();
					if (currentIndex >= 0) {
						items[currentIndex].click();
						closeList();
						button.focus();
					}
					break;
				case 'Escape':
					e.preventDefault();
					closeList();
					button.focus();
					break;
				case 'Tab':
					closeList();
					break;
			}
		});

		// Close dropdown when clicking outside
		const closeDropdownHandler = (e) => {
			if (!button.contains(e.target) && !filterList.contains(e.target)) {
				closeList();
			}
		};

		// Store handler reference on the filterList for cleanup
		filterList._closeDropdownHandler = closeDropdownHandler;
		document.addEventListener('click', closeDropdownHandler);

		return filterList;
	}

	#createFilterTypeDropdown(filterState, columnType) {
		const container = document.createElement('div');
		container.className = 'custom-select';

		const hiddenInput = document.createElement('input');
		hiddenInput.type = 'hidden';
		container.appendChild(hiddenInput);

		const button = document.createElement('button');
		button.type = 'button';
		let ftText = 'Select filter type';
		button.title = ftText;
		button.setAttribute('aria-label', ftText);
		container.appendChild(button);

		let options;

		if (columnType === 'numeric') {
			options = [
				{ value: 'equals', label: 'Equals', help: 'Value exactly equals the specified number.' },
				{ value: 'not equals', label: 'Not Equals', help: 'Value does not equal the specified number.' },
				{ value: 'greater than', label: 'Greater Than', help: 'Value is greater than the specified number.' },
				{ value: 'less than', label: 'Less Than', help: 'Value is less than the specified number.' },
				{ value: 'greater or equal', label: 'Greater or Equal', help: 'Value is greater than or equal to the specified number.' },
				{ value: 'less or equal', label: 'Less or Equal', help: 'Value is less than or equal to the specified number.' },
				{ value: 'range', label: 'Range', help: 'Value is between two numbers (inclusive).\nFormat: min-max or min:max' },
				{ value: 'regex', label: 'Regex', help: 'Filters items that match the specified regular expression.' }
			];
		}
		else {
			options = [
				{ value: 'contains', label: 'Contains', help: 'Filters items that contain the specified text.' },
				{ value: 'equals', label: 'Equals', help: 'Filters items that exactly match the specified text.' },
				{ value: 'starts with', label: 'Starts with', help: 'Filters items that start with the specified text.' },
				{ value: 'ends with', label: 'Ends with', help: 'Filters items that end with the specified text.' },
				{ value: 'wildcard', label: 'Wildcard', help: 'Filters items that match the specified wildcarded (*) pattern.\nMultiple wildcards (*) are supported.' },
				{ value: 'does not contain', label: 'Does not contain', help: 'Filters items that do not contain the specified text.' },
				{ value: 'regex', label: 'Regex', help: 'Filters items that match the specified regular expression.' },
				{ value: 'boolean', label: 'Boolean Expr', help: 'Filters items that match the specified boolean expression.\nSupports \'AND\', \'OR\', \'AND NOT\', \'OR NOT\', and parentheses\ni.e. (TERMA OR TERMB) AND TERMCD AND NOT TERMCDE' }
			];
		}

		// Determine initial value - use filterState.type if valid for this column type
		let initialValue = filterState.type;

		// Validate that the current filterState.type is valid for this column type
		const isValidOption = options.some(o => o.value === initialValue);

		if (!isValidOption) {
			// Fall back to the first option if current type isn't valid
			initialValue = options[0].value;
			filterState.type = initialValue; // Update the state too
		}

		const initialLabel = options.find(o => o.value === initialValue)?.label || options[0].label;

		hiddenInput.value = initialValue;
		button.textContent = initialLabel;

		const filterList = this.#createDropdownList(options, button, hiddenInput);
		container.appendChild(filterList);

		return { container, hiddenInput, button };
	}

	#createPopupHeader(columnId, filterState, columnType, columnName) {
		const header = document.createElement('div');
		header.className = 'filter-popup-header';

		const headerTitle = document.createElement('div');
		headerTitle.className = 'filter-popup-header-title';
		headerTitle.textContent = columnName ? `Filter column values - ${columnName}` : 'Filter column values';

		const filterControls = document.createElement('div');
		filterControls.className = 'filter-popup-controls';

		// Filter type dropdown (type-aware)
		const filterTypeContainer = this.#createFilterTypeDropdown(filterState, columnType);

		// Search input
		const searchInput = document.createElement('input');
		searchInput.type = 'text';

		if (columnType === 'numeric') {
			searchInput.placeholder = 'Enter number of range...';
		}
		else if (columnType === 'ip') {
			searchInput.placeholder = 'Enter IP address...';
		}
		else {
			searchInput.placeholder = 'Search...';
		}

		searchInput.value = filterState.search || '';

		// Search input clear button
		const clearBtn = document.createElement('button');
		clearBtn.className = 'clear-btn';
		clearBtn.textContent = '✕ Clear';
		let cbText = 'Clear the search text';
		clearBtn.title = cbText;
		clearBtn.setAttribute('aria-label', cbText);

		filterControls.appendChild(filterTypeContainer.container);
		filterControls.appendChild(searchInput);
		filterControls.appendChild(clearBtn);

		header.appendChild(headerTitle);
		header.appendChild(filterControls);

		// DONT return the dropdown as toggleButton
		return {
			header,
			searchInput,
			filterTypeSelect: filterTypeContainer.hiddenInput,
			filterTypeButton: filterTypeContainer.button,
			clearBtn
		};
	}

	#renderCheckboxes(config) {
		const {
			checkboxContainer,
			scrollContainer,
			values,
			filterState,
			columnId
		} = config;

		const scrollTop = scrollContainer.scrollTop;
		const visibleCount = 25;
		const startIndex = Math.floor(scrollTop / 30);
		const endIndex = Math.min(startIndex + visibleCount, values.length);

		checkboxContainer.style.top = `${startIndex * 30}px`;

		// Save currently focused checkbox value before clearing
		const activeElement = document.activeElement;
		const focusedValue = (activeElement && activeElement.type === 'checkbox' &&
							 checkboxContainer.contains(activeElement))
			? activeElement.value
			: null;

		checkboxContainer.innerHTML = '';

		const checkedSet = new Set(filterState.checked.map(v => v.toLowerCase()));

		const idPrefix = `filter_${columnId}_`;
		const fragment = document.createDocumentFragment();
		const spansToCheck = [];

		for (let i = startIndex; i < endIndex; i++) {
			const value = values[i];
			const id = idPrefix + String(value).replace(/[^a-zA-Z0-9]/g, '_');

			const label = document.createElement('label');
			label.classList.add('custom-checkbox');

			const checkbox = document.createElement('input');
			checkbox.type = 'checkbox';
			checkbox.id = id;
			checkbox.value = value;
			checkbox.checked = checkedSet.has(String(value).toLowerCase());

			const span = document.createElement('span');
			span.textContent = value;

			label.appendChild(checkbox);
			label.appendChild(span);
			label.setAttribute('data-index', i);

			fragment.appendChild(label);
			spansToCheck.push(span);
		}

		checkboxContainer.appendChild(fragment);

		// Restore focus after re-render
		if (focusedValue !== null) {
			requestAnimationFrame(() => {
				const checkboxToFocus = checkboxContainer.querySelector(`input[value="${CSS.escape(focusedValue)}"]`);
				if (checkboxToFocus) {
					checkboxToFocus.focus();
				}
			});
		}

		// Attach instant-hover tooltips to truncated checkbox spans.
		// Uses requestAnimationFrame so scrollWidth measurements are accurate
		// after the DOM has been painted. The shared tooltip element is created
		// once and registered in #filterTooltipIds so #cleanupAllPopups handles it.
		requestAnimationFrame(() => {
			if (!this.#filterCheckboxTooltip) {
				const tooltip = this.#createTooltip();
				const tooltipId = `${this._widgetid}-checkbox-trunc-tooltip`;
				tooltip.id = tooltipId;
				this.#filterTooltipIds.add(tooltipId);
				this.#filterCheckboxTooltip = tooltip;
			}
			this.#attachTruncationTooltips(spansToCheck, this.#filterCheckboxTooltip);
		});
	}

	#setupCheckboxKeyboardNavigation(checkboxContainer, scrollContainer) {
		let isKeyboardMode = false;

		// Detect mouse wheel usage to exit keyboard mode
		const handleWheel = (e) => {
			// Exit keyboard mode immediately
			isKeyboardMode = false;

			// If a checkbox has focus, blur it and focus the scroll
			if (document.activeElement &&
				document.activeElement.type === 'checkbox' &&
				checkboxContainer.contains(document.activeElement)) {

				document.activeElement.blur();

				// Don't preventDefault - let the scroll happen naturally
				// Just ensure scroll container can receive the scroll
				scrollContainer.focus();
			}
		};

		// Attach wheel listener to multiple elements to catch it everywhere
		scrollContainer.addEventListener('wheel', handleWheel, { passive: true });
		checkboxContainer.addEventListener('wheel', handleWheel, { passive: true });

		// Also listen on document for any wheel event in this area
		const documentWheelHandler = (e) => {
			// Check if the wheel event happened inside our scroll container
			if (scrollContainer.contains(e.target) || checkboxContainer.contains(e.target)) {
				handleWheel(e);
			}
		};

		document.addEventListener('wheel', documentWheelHandler, { passive: true });

		// Store references for cleanup
		scrollContainer._wheelHandler = handleWheel;
		checkboxContainer._wheelHandler = handleWheel;
		scrollContainer._documentWheelHandler = documentWheelHandler;

		checkboxContainer.addEventListener('keydown', (e) => {
			const target = e.target;

			// Only handle if we're on a checkbox
			if (target.type !== 'checkbox') return;

			isKeyboardMode = true;

			const currentLabel = target.closest('label');
			if (!currentLabel) return;

			let nextLabel = null;

			switch(e.key) {
				case 'ArrowDown':
					e.preventDefault();
					nextLabel = currentLabel.nextElementSibling;

					// If no next sibling, we need to scroll down to render more
					if (!nextLabel) {
						const currentIndex = parseInt(currentLabel.getAttribute('data-index'), 10);
						const newScrollTop = (currentIndex + 2) * 30; // Scroll down one row
						scrollContainer.scrollTop = newScrollTop;

						// Wait for re-render, then focus next checkbox
						requestAnimationFrame(() => {
							requestAnimationFrame(() => {
								const labels = checkboxContainer.querySelectorAll('label');
								const nextCheckbox = Array.from(labels).find(
									lbl => parseInt(lbl.getAttribute('data-index'), 10) === currentIndex + 1
								)?.querySelector('input[type="checkbox"]');

								if (nextCheckbox && isKeyboardMode) {
									nextCheckbox.focus();
								}
							});
						});
						return;
					}
					break;

				case 'ArrowUp':
					e.preventDefault();
					nextLabel = currentLabel.previousElementSibling;

					// If no previous sibling, we need to scroll up to render more
					if (!nextLabel) {
						const currentIndex = parseInt(currentLabel.getAttribute('data-index'), 10);
						if (currentIndex > 0) {
							const newScrollTop = Math.max(0, (currentIndex - 2) * 30); // Scroll up one row
							scrollContainer.scrollTop = newScrollTop;

							// Wait for re-render, then focus previous checkbox
							requestAnimationFrame(() => {
								requestAnimationFrame(() => {
									const labels = checkboxContainer.querySelectorAll('label');
									const prevCheckbox = Array.from(labels).find(
										lbl => parseInt(lbl.getAttribute('data-index'), 10) === currentIndex - 1
									)?.querySelector('input[type="checkbox"]');

									if (prevCheckbox && isKeyboardMode) {
										prevCheckbox.focus();
									}
								});
							});
						}
						return;
					}
					break;

				case 'Home':
					e.preventDefault();
					scrollContainer.scrollTop = 0;

					// Wait for re-render, then focus first checkbox
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							nextLabel = checkboxContainer.firstElementChild;
							if (nextLabel && isKeyboardMode) {
								const nextCheckbox = nextLabel.querySelector('input[type="checkbox"]');
								if (nextCheckbox) {
									nextCheckbox.focus();
								}
							}
						});
					});
					return;

				case 'End':
					e.preventDefault();
					scrollContainer.scrollTop = scrollContainer.scrollHeight;

					// Wait for re-render, then focus last checkbox
					requestAnimationFrame(() => {
						requestAnimationFrame(() => {
							nextLabel = checkboxContainer.lastElementChild;
							if (nextLabel && isKeyboardMode) {
								const nextCheckbox = nextLabel.querySelector('input[type="checkbox"]');
								if (nextCheckbox) {
									nextCheckbox.focus();
								}
							}
						});
					});
					return;

				case 'Escape':
					// Escape exists keyboard mode
					isKeyboardMode = false;
					if (document.activeElement && document.activeElement.type === 'checkbox') {
						document.activeElement.blur();
					}
					scrollContainer.focus();
					return;

				default:
					return;
			}

			if (nextLabel) {
				const nextCheckbox = nextLabel.querySelector('input[type="checkbox"]');
				if (nextCheckbox && isKeyboardMode) {
					nextCheckbox.focus();
					this.#scrollCheckboxIntoView(nextLabel, scrollContainer);
				}
			}
		});
	}

	#scrollCheckboxIntoView(label, scrollContainer) {
		const labelRect = label.getBoundingClientRect();
		const containerRect = scrollContainer.getBoundingClientRect();

		const labelTop = labelRect.top - containerRect.top + scrollContainer.scrollTop;
		const labelBottom = labelRect.bottom - containerRect.top + scrollContainer.scrollTop;

		// Scroll if label is above visible area
		if (labelTop < scrollContainer.scrollTop) {
			scrollContainer.scrollTop = labelTop;
		}
		// Scroll if label is below visible area
		else if (labelBottom > scrollContainer.scrollTop + scrollContainer.clientHeight) {
			scrollContainer.scrollTop = labelBottom - scrollContainer.clientHeight;
		}
	}

	#setupPopupEventHandlers(config) {
		const {
			popup, columnId, columnType, searchInput, filterTypeSelect, filterTypeButton, clearBtn,
			applyButton, clearFiltersButton, warningIcon, scrollContainer,
			checkboxContainer, spacer, sortedValues, summary, toggleButton
		} = config;

		const getFocusable = () => Array.from(popup.querySelectorAll(
			'button:not(:disabled), input:not(:disabled), [tabindex="0"], [tabindex]:not([tabindex="-1"])'
		)).filter(el => {
			if (!popup.contains(el)) return false;
			const style = getComputedStyle(el);
			return style.display !== 'none'
				&& style.visibility !== 'hidden'
				&& style.opacity !== '0';
		});

		const trapFocus = (e) => {
			if (popup.style.display !== 'flex') return;
			if (e.key !== 'Tab') return;

			const focusable = getFocusable();
			if (focusable.length === 0) return;

			const first = focusable[0];
			const last = focusable[focusable.length - 1];
			const active = document.activeElement;

			if (!popup.contains(active)) {
				e.preventDefault();
				e.stopPropagation();
				first.focus();
				return;
			}

			if (e.shiftKey) {
				if (active === first) {
					e.preventDefault();
					e.stopPropagation();
					last.focus();
				}
			}
			else {
				if (active === last) {
					e.preventDefault();
					e.stopPropagation();
					first.focus();
				}
			}
		};

		document.addEventListener('keydown', trapFocus, true);
		popup._trapFocus = trapFocus;

		let filteredValues = [...sortedValues];
		let isAllSelected = this.#getFilterState(columnId).allSelected;
		let lastCheckedCheckbox = null;

		// Store sortedValues in popup for later updates
		let currentSortedValues = sortedValues;

		// Capture initial state when popup is opened
		const initialState = {
			search: this.#getFilterState(columnId).search || '',
			checked: [...(this.#getFilterState(columnId).checked || [])],
			type: this.#getFilterState(columnId).type
		};

		const renderVisibleCheckboxes = () => {
			const filterState = this.#getFilterState(columnId);

			this.#renderCheckboxes({
				checkboxContainer,
				scrollContainer,
				values: filteredValues,
				filterState,
				columnId
			});
		};

		const updateSummary = () => {
			const filterState = this.#getFilterState(columnId);
			const checked = filterState.checked.length || 0;
			if (summary) summary.textContent = `${checked} selected`;
		};

		const updateWarningIcon = () => {
			const filterState = this.#getFilterState(columnId);
			const anyChecked = filterState.checked.length > 0;
			const hasSearchText = searchInput.value.trim() !== '';
			warningIcon.style.display = (anyChecked && hasSearchText) ? 'flex' : 'none';
		};

		const updateClearFiltersButton = () => {
			const filterState = this.#getFilterState(columnId);
			clearFiltersButton.style.visibility = (filterState.checked.length > 0 || filterState.search !== '') ? 'visible' : 'hidden';
		};

		function getIndexOfCheckbox(checkbox) {
			const value = checkbox.value;
			return filteredValues.indexOf(value);
		}

		const handleInput = () => {
			scrollContainer.scrollTop = 0;
			const query = searchInput.value.toLowerCase();
			const filterState = this.#getFilterState(columnId);

			// Check if sortedValues was updated by #updateFilterPopupValues
			if (popup.dataset.sortedValues) {
				try {
					currentSortedValues = JSON.parse(popup.dataset.sortedValues);
					delete popup.dataset.sortedValues; // Clear after reading
				}
				catch (e) {
					console.error('Failed to parse updated sortedValues', e);
				}
			}

			filteredValues = currentSortedValues.filter(v => {
				const text = String(v).toLowerCase();
				return this.#matchesFilter(text, query, filterTypeSelect.value, false, columnType);
			});

			const filteredValuesSet = new Set(filteredValues.map(v => String(v).toLowerCase()));
			filterState.checked = filterState.checked.filter(v => filteredValuesSet.has(v));
			filterState.search = query;

			isAllSelected = filteredValues.length > 0 &&
				filteredValues.length === filterState.checked.length;

			toggleButton.textContent = isAllSelected ? 'Uncheck All' : 'Select All';

			spacer.style.height = `${filteredValues.length * 30}px`;
			renderVisibleCheckboxes();
			updateSummary();
			updateWarningIcon();
			updateClearFiltersButton();
		};

		filterTypeSelect.addEventListener('filterTypeChanged', (e) => {
			handleInput();
		});

		// Store handleInput reference so #updateFilterPopupValues can call it
		searchInput._handleInputFunction = handleInput;

		const setupInputHandler = () => {
			const filterMode = filterTypeSelect.value;
			searchInput.removeEventListener('input', currentInputHandler);

			const newInputHandler = filterMode === 'boolean'
				? this.debounce(handleInput, 1000)
				: (sortedValues.length > 250
					? this.debounce(handleInput, 300)
					: handleInput);

			searchInput.addEventListener('input', newInputHandler);
			currentInputHandler = newInputHandler;
		};

		let currentInputHandler;
		setupInputHandler();

		clearBtn.addEventListener('click', () => {
			searchInput.value = '';
			handleInput();
			lastCheckedCheckbox = null;
		});

		toggleButton.addEventListener('click', (e) => {
			e.stopPropagation();
			e.preventDefault();

			const filterState = this.#getFilterState(columnId);
			const valuesToCheck = filteredValues.length !== sortedValues.length ?
				filteredValues : sortedValues;

			const checkedSet = new Set(filterState.checked);
			isAllSelected = valuesToCheck.length > 0 &&
				valuesToCheck.every(value => checkedSet.has(String(value).toLowerCase()));

			if (isAllSelected) {
				filterState.checked = [];
				isAllSelected = false;
				toggleButton.textContent = 'Select All';
			}
			else {
				filterState.checked = valuesToCheck.map(value => String(value).toLowerCase());
				isAllSelected = true;
				toggleButton.textContent = 'Uncheck All';
			}

			renderVisibleCheckboxes();
			updateSummary();
			updateWarningIcon();
			updateClearFiltersButton();
		});

		checkboxContainer.addEventListener('change', (event) => {
			const cb = event.target;
			if (cb.type !== 'checkbox') return;

			const val = cb.value.toLowerCase();
			const filterState = this.#getFilterState(columnId);

			if (cb.checked) {
				if (!filterState.checked.includes(val)) {
					filterState.checked.push(val);
				}
			}
			else {
				filterState.checked = filterState.checked.filter(v => v !== val);
			}

			lastCheckedCheckbox = cb;
			isAllSelected = (filterState.checked.length === filteredValues.length);
			toggleButton.textContent = isAllSelected ? 'Uncheck All' : 'Select All';

			updateSummary();
			updateWarningIcon();
			updateClearFiltersButton();
		});

		checkboxContainer.addEventListener('click', (event) => {
			const cb = event.target;
			if (cb.type !== 'checkbox') return;

			const label = cb.closest('label');
			const checkboxIndex = parseInt(label.getAttribute('data-index'), 10);
			const filterState = this.#getFilterState(columnId);

			if (event.shiftKey && lastCheckedCheckbox) {
				event.preventDefault();
				event.stopPropagation();

				const lastCheckedIndex = getIndexOfCheckbox(lastCheckedCheckbox);
				if (lastCheckedIndex !== -1) {
					const [from, to] = [Math.min(lastCheckedIndex, checkboxIndex), Math.max(lastCheckedIndex, checkboxIndex)];
					const shouldCheck = cb.checked;
					const checkedSet = new Set(filterState.checked);

					for (let j = from; j <= to; j++) {
						const value = filteredValues[j];
						const elementVal = String(value).toLowerCase();

						if (shouldCheck) {
							checkedSet.add(elementVal);
						}
						else {
							checkedSet.delete(elementVal);
						}
					}

					filterState.checked = Array.from(checkedSet);

					renderVisibleCheckboxes();
					updateSummary();
					updateWarningIcon();
					updateClearFiltersButton();
				}
			}

			lastCheckedCheckbox = cb;
			isAllSelected = (filterState.checked?.length === filteredValues.length);
			toggleButton.textContent = isAllSelected ? 'Uncheck All' : 'Select All';
		});

		let rafId = null;
		scrollContainer.addEventListener('scroll', () => {
			if (rafId) cancelAnimationFrame(rafId);
			rafId = requestAnimationFrame(renderVisibleCheckboxes);
		}, { passive: true });

		this.#setupCheckboxKeyboardNavigation(checkboxContainer, scrollContainer);

		applyButton.addEventListener('click', (e) => {
			e.stopPropagation();
			e.preventDefault();

			const filterState = this.#getFilterState(columnId);
			filterState.type = filterTypeSelect.value;
			filterState.search = searchInput.value.trim();

			// Validate regex if that's the filter type
			if (filterState.type === 'regex' && filterState.search) {
				try {
					new RegExp(filterState.search);
				}
				catch (error) {
					this.#showCustomAlert(
						`${error.message}`,
						'Regex Error'
					);
					return;
				}
			}

			this.invalidRegex = false;
			popup.style.display = 'none';

			if (popup._triggerElement) {
				popup._triggerElement.setAttribute('aria-expanded', 'false');
				popup._triggerElement.focus();
			}

			this.#isUserInitiatedFilterChange =true;

			setTimeout(() => {
				this.#applyAllFilters();

				if (this.invalidRegex) {
					this.#showCustomAlert(
						`${this.invalidRegexError || 'Please check your pattern'}`,
						'Regex Error'
					);
					const th = this.allThs.find(t => this.#getStableColumnId(t) === columnId);
					if (th) {
						const filterIcon = th.querySelector('.filter-icon');
						if (filterIcon) {
							const popup = document.getElementById(`${this.#values_table.id}-${this._widgetid}-popup-${columnId}`);
							if (popup) {
								popup.style.display = 'flex';
								this._pauseUpdating();
							}
						}
					}
				}
				else {
					this._resumeUpdating();
				}

				this.#isUserInitiatedFilterChange = false;
			}, 0);
		});

		searchInput.addEventListener('keydown', (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				applyButton.click();
			}
		});

		clearFiltersButton.addEventListener('click', (e) => {
			e.stopPropagation();
			e.preventDefault();

			const filterState = this.#getFilterState(columnId);

			searchInput.value = '';
			filterState.checked = [];
			filterState.search = '';

			if (filterTypeButton.getAttribute('aria-expanded') === 'true') {
				filterTypeButton.click();
			}

			filterTypeButton.textContent = columnType === 'text' ? 'Contains' : 'Equals';
			filterTypeSelect.value = columnType === 'text' ? 'contains' : 'equals';

			isAllSelected = false;
			toggleButton.textContent = 'Select All';

			// Get possible values using shared method
			const sortedVisibleValues = this.#getPossibleValuesForColumn(columnId);

			// Update currentSortedValues and trigger re-render
			currentSortedValues = sortedVisibleValues;
			filteredValues = [...currentSortedValues];
			popup.dataset.sortedValues = JSON.stringify(sortedVisibleValues);

			// Update UI to show all possible values
			spacer.style.height = `${filteredValues.length * 30}px`;
			scrollContainer.scrollTop = 0;
			renderVisibleCheckboxes();

			updateSummary();
			updateWarningIcon();
			updateClearFiltersButton();
			lastCheckedCheckbox = null;

			if ((this.#selected_items.length > 0 && this.#selected_items[0].itemid !== this.#null_id) ||
					(this.#selected_hostid !== this.#null_id && this.#selected_hostid !== null) ||
					(this.#selected_hostgroupid !== null && this.#selected_hostgroupid !== this.#null_id)) {
				this.#clearFiltersClickedWithSelections = true;
				this.#selected_items = [{ itemid: this.#null_id, name: null }];
				this.#selected_hostid = this.#null_id;
				this.#selected_hostgroupid = this.#null_id;
			}

			this.#isUserInitiatedFilterChange = true;
		});

		// Store callback references on popup for Cancel button access
		popup._cancelCallbacks = {
			updateSummary,
			updateWarningIcon,
			updateClearFiltersButton,
			renderVisibleCheckboxes,
			toggleButton,
			getCurrentFilteredValues: () => filteredValues
		};

		// Initial render
		const filterState = this.#getFilterState(columnId);
		if (filterState.search) {
			searchInput.value = filterState.search;
			handleInput();
		}
		else {
			spacer.style.height = `${sortedValues.length * 30}px`;
			renderVisibleCheckboxes();
			updateSummary();
			updateClearFiltersButton();
		}
	}

	#createFilterPopup(columnId, sortedValues, columnType) {
		// Create header with title and controls
		const th = this.allThs.find(t => this.#getStableColumnId(t) === columnId);
		const columnName = th ? this.#extractColumnName(th) : '';

		const popup = document.createElement('div');
		popup.style.display = 'none';
		popup.className = 'filter-popup';
		popup.id = `${this.#values_table.id}-${this._widgetid}-popup-${columnId}`;
		popup.dataset.columnId = columnId;
		popup.setAttribute('role', 'dialog');
		popup.setAttribute('aria-modal', 'true');
		popup.setAttribute('aria-label', `Filter column values${columnName ? ' - ' + columnName : ''}`);

		// Clean up old popup for this column if it exists
		const oldPopup = document.getElementById(popup.id);
		if (oldPopup) {
			this.cleanupDraggableState(popup.id);
			oldPopup.remove();
		}

		// Track this popup ID
		this.#popupIds.add(popup.id);

		const filterState = this.#getFilterState(columnId);
		let filteredValues = sortedValues;
		let isAllSelected = filterState.allSelected;

		const { header, searchInput, filterTypeSelect, filterTypeButton, clearBtn } =
			this.#createPopupHeader(columnId, filterState, columnType, columnName);

		// Create checkbox container with virtual scrolling
		const { scrollContainer, checkboxContainer, spacer } =
			this.#createCheckboxContainer();

		// Create footer with buttons
		const { footer, applyButton, warningIcon, clearFiltersButton, summary, toggleButton } =
			this.#createPopupFooter(columnId);

		// Calculate popup width based on content
		const calculatedWidth = this.#calculatePopupWidth(sortedValues);
		popup.style.width = `${calculatedWidth}px`;

		popup.appendChild(header);
		popup.appendChild(scrollContainer);
		popup.appendChild(footer);

		// Cache element references on the popup for fast access later
		popup._elements = {
			scrollContainer,
			spacer,
			checkboxContainer,
			searchInput,
			summary,
			toggleButton
		};

		// Setup event handlers
		this.#setupPopupEventHandlers({
			popup,
			columnId,
			columnType,
			searchInput,
			filterTypeSelect,
			filterTypeButton,
			clearBtn,
			applyButton,
			clearFiltersButton,
			warningIcon,
			scrollContainer,
			checkboxContainer,
			spacer,
			sortedValues,
			filteredValues,
			isAllSelected,
			summary,
			toggleButton
		});

		// Make the popup draggable using the header as the handle
		this.makeDraggable(popup, header);

		return popup;
	}

	#createFilterUI(th, columnId) {
		const columnName = this.#extractColumnName(th);
		const filterIcon = document.createElement('span');
		filterIcon.className = 'filter-icon';
		filterIcon.dataset.columnId = columnId;
		filterIcon.setAttribute('aria-label', `Filter ${columnName} column`);
		filterIcon.setAttribute('tabindex', '0');
		filterIcon.setAttribute('role', 'button');
		filterIcon.setAttribute('aria-haspopup', 'dialog');
		filterIcon.setAttribute('aria-expanded', 'false');

		filterIcon.innerHTML = `
			<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#9ca3af" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
				<path d="M3 4h18l-7 8v6l-4 2v-8L3 4z"/>
			</svg>
		`;

		// A different style to consider
/*		filterIcon.innerHTML = `
			<svg width="14" height="14" viewBox="0 0 24 24" fill="#9ca3af" stroke="none">
				<path d="M19,2H5A3,3,0,0,0,2,5V6.17a3,3,0,0,0,.25,1.2l0,.06a2.81,2.81,0,0,0,.59.86L9,14.41V21a1,1,0,0,0,.47.85A1,1,0,0,0,10,22a1,1,0,0,0,.45-.11l4-2A1,1,0,0,0,15,19V14.41l6.12-6.12a2.81,2.81,0,0,0,.59-.86l0-.06A3,3,0,0,0,22,6.17V5A3,3,0,0,0,19,2ZM13.29,13.29A1,1,0,0,0,13,14v4.38l-2,1V14a1,1,0,0,0-.29-.71L5.41,8H18.59ZM20,6H4V5A1,1,0,0,1,5,4H19a1,1,0,0,1,1,1Z"/>
			</svg>
		`;*/

		const openPopup = () => {
			let popup = document.getElementById(`${this.#values_table.id}-${this._widgetid}-popup-${columnId}`);

			let columnInfo = this.#getColumnData(columnId);
			columnInfo.cachedSortedValues = this.#getPossibleValuesForColumn(columnId);
			let sortedValues = columnInfo.cachedSortedValues;

			// Lazy create popup on first click
			if (!popup) {
				popup = this.#createFilterPopup(columnId, sortedValues, columnInfo.columnType);
				document.body.appendChild(popup);
			}

			popup._triggerElement = filterIcon;
			filterIcon.setAttribute('aria-expanded', popup.style.display === 'flex' ? 'false' : 'true');

			this.#toggleFilterPopup(popup, filterIcon, columnId, sortedValues);
		};

		filterIcon.addEventListener('click', (e) => {
			e.stopPropagation();
			openPopup();
		});

		// Keyboard activation
		filterIcon.addEventListener('keydown', (e) => {
			if (e.key === 'Enter' || e.key === ' ') {
				e.preventDefault();
				e.stopPropagation();
				openPopup();
			}
		});

		const arrowSpan = th.querySelector('span#arrow');
		if (arrowSpan) {
			th.insertBefore(filterIcon, arrowSpan);
		}
		else {
			th.appendChild(filterIcon);
		}

		// Update icon state if filter is already applied
		this.#updateFilterIconState(filterIcon, columnId);
	}

	#createColumnFilters() {
		this.allThs.forEach((th) => {
			// Skip action column
			if (th.classList.contains('action-column')) {
				return;
			}

			const columnId = this.#getStableColumnId(th);
			const columnIndex = parseInt(th.id);

			// Initialize or get column data
			const columnInfo = this.#initializeColumn(th, columnIndex);

			// Collect all values for this column (for type detection)
			const filterValues = new Set();

			this.#rowsArray.forEach(rowObj => {
				const tr = rowObj.row;
				if (this.#isResetRow(tr) || this.#isFooterRow(tr)) return;

				const td = this.#getCellByColumnId(tr, columnIndex);
				if (td) {
					const value = this.#extractCellValue(td);
					if (value) filterValues.add(value);
				}
			});

			if (filterValues.size === 0) return; // Skip empty columns

			const valuesArray = Array.from(filterValues);

			// Determine column type
			columnInfo.columnType = this.#detectColumnType(valuesArray);

			// Set default filter type based on column type (only if not already set)
			if (!columnInfo.filterState.type || columnInfo.filterState.type === 'contains') {
				if (columnInfo.columnType === 'numeric') {
					columnInfo.filterState.type = 'equals';
				}
				else {
					columnInfo.filterState.type = 'contains';
				}
			}

			// Create filter icon (popup will be lazy loaded on click)
			this.#createFilterUI(th, columnId);
		});
	}

	#toggleFilterPopup(popup, filterIcon, columnId, sortedValues) {
		// Close all other popups and reset their state
		document.querySelectorAll('.filter-popup').forEach(p => {
			if (p !== popup && p.style.display === 'flex') {
				this.#resetPopupToInitialState(p);
				p.style.display = 'none';
			}
		});

		if (popup.style.display === 'flex') {
			popup.style.display = 'none';
			if (popup._triggerElement) {
				popup._triggerElement.setAttribute('aria-expanded', 'false');
			}

			this._resumeUpdating();
			return;
		}

		const filterState = this.#getFilterState(columnId);
		// Use passed sortedValues or recalculate only if not provided
		if (!sortedValues) {
			const columnInfo = this.#getColumnData(columnId);
			columnInfo.cachedSortedValues = this.#getPossibleValuesForColumn(columnId);
			sortedValues = columnInfo.cachedSortedValues;
		}

		this.#updateFilterPopupValues(popup, columnId, sortedValues, filterState);

		// Mark that this popup has been opened
		popup.dataset.hasBeenOpened = 'true';

		// STORE INITIAL STATE in popup's dataset
		popup.dataset.initialState = JSON.stringify({
			search: filterState.search || '',
			checked: [...(filterState.checked || [])],
			type: filterState.type
		});

		popup.style.visibility = 'hidden';
		popup.style.display = 'flex';
		popup.style.left = '0px';
		popup.style.top = '0px';

		const scrollContainer = popup.querySelector('.filter-popup-scroll-container');
		if (scrollContainer) {
			scrollContainer.scrollTop = 0;
		}

		const rect = filterIcon.getBoundingClientRect();
		const popupHeight = popup.offsetHeight;
		const popupWidth = popup.offsetWidth;
		const padding = 10;

		let topPos = rect.bottom + 5;
		if (topPos + popupHeight > window.innerHeight - padding) {
			topPos = rect.top - popupHeight - 5;
			if (topPos < padding) topPos = padding;
		}

		let leftPos = rect.left;
		if (leftPos + popupWidth > window.innerWidth - padding) {
			leftPos = window.innerWidth - popupWidth - padding;
			if (leftPos < padding) leftPos = padding;
		}

		popup.style.left = `${leftPos}px`;
		popup.style.top = `${topPos}px`;
		popup.style.visibility = 'visible';

		requestAnimationFrame(() => {
			const searchInput = popup.querySelector('input[type="text"]');
			if (searchInput) searchInput.focus();
		});

		this._pauseUpdating();
	}

	#updateFilterIconState(filterIcon, columnId) {
		const filterState = this.#getFilterState(columnId);
		if (!filterState) return;

		const hasChecked = filterState.checked.length > 0;
		const hasSearch = filterState.search !== '';

		if (hasChecked || hasSearch) {
			filterIcon.classList.add('active');
			filterIcon.classList.remove('filter-error');
			filterIcon.title = 'Filter applied!';
			this.#activeFilters.add(columnId);
		}
		else {
			filterIcon.classList.remove('active');
			filterIcon.classList.remove('filter-error');
			filterIcon.title = 'Click to filter this column';
			this.#activeFilters.delete(columnId);
		}
	}

	#updateFilterPopupValues(popup, columnId, sortedValues, filterState) {
		// Use cached element references
		const { scrollContainer, spacer, checkboxContainer, searchInput, summary, toggleButton } = popup._elements || {};

		if (!scrollContainer || !spacer || !checkboxContainer) return;

		// Store the new sortedValues in the popup's dataset so handleInput can access them
		popup.dataset.sortedValues = JSON.stringify(sortedValues);

		if (searchInput && searchInput._handleInputFunction) {
			// If handleInput exists, trigger it to recalculate filteredValues with new sortedValues
			searchInput._handleInputFunction();
		}
		else {
			// Fallback: manually update if handleInput isn't available
			spacer.style.height = `${sortedValues.length * 30}px`;
			scrollContainer.scrollTop = 0;

			// Simple render without filtering
			const renderBasic = () => {
				this.#renderCheckboxes({
					checkboxContainer,
					scrollContainer,
					values: sortedValues,
					filterState,
					columnId
				});
			};

			renderBasic();

			// Update scroll handler
			const oldScrollHandler = scrollContainer._scrollHandler;
			if (oldScrollHandler) {
				scrollContainer.removeEventListener("scroll", oldScrollHandler);
			}

			const newScrollHandler = () => renderBasic();
			scrollContainer._scrollHandler = newScrollHandler;
			scrollContainer.addEventListener('scroll', newScrollHandler);
		}

		// Update summary
		if (summary) {
			summary.textContent = `${filterState.checked.length} selected`;
		}

		// Update toggle button text
		if (toggleButton) {
			const isAllSelected = sortedValues.length > 0 &&
				sortedValues.length === filterState.checked.length;
			toggleButton.textContent = isAllSelected ? 'Uncheck All': 'Select All';
		}
	}

	#refreshAllFilterPopups() {
		// Pre-compute all column info
		const columnInfoMap = new Map();

		this.#columnData.forEach((columnInfo, columnId) => {
			const filterState = columnInfo.filterState;
			const th = this.allThs.find(t => this.#getStableColumnId(t) === columnId);
			if (!th) return;

			const popupId = `${this.#values_table.id}-${this._widgetid}-popup-${columnId}`;
			const popup = document.getElementById(popupId);
			if (!popup) return;

			const useAllValues = filterState.search === '' && filterState.checked.length > 0;

			columnInfoMap.set(columnId, {
				th,
				popup,
				filterState,
				columnIndex: parseInt(th.id),
				visibleValues: useAllValues
					? new Set(this.#getPossibleValuesForColumn(columnId))
					: new Set(),
				skipVisibleRowScan: useAllValues
			});
		});

		// Single pass through visible rows - collect all column values at once
		this.#visibleRows.forEach(rowObj => {
			const tr = rowObj.row;
			if (this.#isResetRow(tr) || this.#isFooterRow(tr)) return;

			// Get the pre-cached cell map for this row
			const metadata = this.#rowMetadata.get(tr);
			if (!metadata) return;

			const cellMap = metadata.cellsByColumn;

			// Collect values for all columns in one pass
			columnInfoMap.forEach((info) => {
				if (info.skipVisibleRowScan) return;

				const td = cellMap.get(info.columnIndex);
				if (td) {
					const value = this.#extractCellValue(td);
					if (value) info.visibleValues.add(value);
				}
			});
		});

		// Update all popups
		columnInfoMap.forEach((info, columnId) => {
			const visibleValuesArray = Array.from(info.visibleValues);
			const columnType = this.#getColumnType(columnId) || 'text';
			const sortedVisibleValues = this.#sortFilterValues(visibleValuesArray, columnType);

			// Update cache since filters changed
			const columnInfo = this.#getColumnData(columnId);
			if (columnInfo) {
				columnInfo.cachedSortedValues = sortedVisibleValues;
			}

			this.#updateFilterPopupValues(info.popup, columnId, sortedVisibleValues, info.filterState);
		});
	}

	#applyAllFilters(updateDisplayNow = true) {
		this.invalidRegex = false;
		const columns = this._fields.columns;
		const hasBarGauges = this._fields.bar_gauge_layout === 0 || this._fields.layout === 50;

		// Rebuild active filters set and cache column lookups
		this.#activeFilters.clear();
		const activeFilterCache = new Map();

		this.#columnData.forEach((columnInfo, columnId) => {
			const filterState = columnInfo.filterState;
			const hasChecked = filterState.checked && filterState.checked.length > 0;
			const hasSearch = filterState.search && filterState.search.trim() !== '';

			if (hasChecked || hasSearch) {
				// Don't activate filters for hidden columns — their filter state
				// is preserved for restore but must not affect visible row counts
				if (this.#hiddenColumns.has(columnId)) return;

				this.#activeFilters.add(columnId);

				const th = this.allThs.find(t => this.#getStableColumnId(t) === columnId);
				if (th) {
					const columnType = columnInfo.columnType || 'text';
					const checkedSet = hasChecked ? new Set(filterState.checked) : null;

					activeFilterCache.set(columnId, {
						filterState,
						columnType,
						columnIndex: parseInt(th.id),
						checkedSet,
						searchValue: (filterState.search || '').trim().toLowerCase(),
						filterMode: filterState.type || 'contains'
					});
				}
			}
		});

		// Apply filters to all rows
		for (const rowObj of this.#rowsArray) {
			const tr = rowObj.row;

			if (this.#isResetRow(tr) || this.#isFooterRow(tr)) {
				rowObj.status = 'display';
				continue;
			}

			let showRow = true;

			for (const [columnId, filterCache] of activeFilterCache) {
				const { filterState, columnType, columnIndex, checkedSet, searchValue, filterMode } = filterCache;

				const td = this.#getCellByColumnId(tr, columnIndex);

				if (!td) {
					showRow = false;
					break;
				}

				const text = this.#extractCellValue(td).toLowerCase();
				let matchesThisColumn = true;

				if (checkedSet) {
					matchesThisColumn = checkedSet.has(text);
				}
				else if (searchValue !== '') {
					matchesThisColumn = this.#matchesFilter(text, searchValue, filterMode, false, columnType);
				}

				if (!matchesThisColumn) {
					showRow = false;
					break;
				}
			}

			rowObj.status = showRow ? 'display' : 'hidden';
		}

		this.#updateVisibleRowsCache();

		// COMBINED PASS: Collect stats AND update bar gauges in single iteration
		let columnStats = [];
		if (hasBarGauges) {
			// Pre-cache static column definitions to avoid repeated lookups
			const columnDefCache = new Map();

			for (const rowObj of this.#visibleRows) {
				const tr = rowObj.row;
				const allTdsInRow = tr.children;

				// Track which columns we've already processed in this row to avoid duplicates
				const processedColumns = new Set();

				for (let i = 0; i < allTdsInRow.length; i++) {
					const td = allTdsInRow[i];

					// Check if this is a bar gauge
					const gauge = td.querySelector('z-bar-gauge');
					const isBarGauge = gauge !== null;
					const isSparkLine = !isBarGauge && td.querySelector('z-sparkline') !== null;

					if (isSparkLine) continue;

					const hintboxContent = (td.getAttribute('data-hintbox-html') ?? td.getAttribute('data-hintbox-contents'));
					if (!hintboxContent) continue;

					const indexStr = td.getAttribute('column-id');
					if (indexStr == null) continue;

					const indexNum = parseInt(indexStr, 10);
					if (isNaN(indexNum)) continue;

					// Skip if we've already processed this column in this row
					if (processedColumns.has(indexNum)) continue;
					processedColumns.add(indexNum);

					let value;
					if (isBarGauge && gauge) {
						value = parseFloat(gauge.getAttribute('value'));
						if (isNaN(value)) continue;
					}
					else {
						value = this.#extractCellValue(td, { parseNumeric: true });
						if (value === null) continue;
					}

					// Get or create cached column definition
					let cachedDef = columnDefCache.get(indexNum);
					if (!cachedDef) {
						const columnDef = columns?.[indexNum];
						if (!columnDef) continue;

						const hasStaticMin = columnDef.min !== undefined && columnDef.min !== '';
						const hasStaticMax = columnDef.max !== undefined && columnDef.max !== '';
						const staticMin = hasStaticMin ? parseFloat(columnDef.min) : null;
						const staticMax = hasStaticMax ? parseFloat(columnDef.max) : null;

						cachedDef = { indexNum, hasStaticMin, hasStaticMax, staticMin, staticMax };
						columnDefCache.set(indexNum, cachedDef);
					}

					const { hasStaticMin, hasStaticMax, staticMin, staticMax } = cachedDef;

					// Accumulate stats
					if (!columnStats[indexNum]) {
						columnStats[indexNum] = {
							min: hasStaticMin ? staticMin : Infinity,
							max: hasStaticMax ? staticMax : -Infinity,
							sum: 0,
							needsUpdate: false
						};
					}

					columnStats[indexNum].sum += value;

					if (!hasStaticMin) {
						const newMin = Math.min(columnStats[indexNum].min, value);
						if (newMin !== columnStats[indexNum].min) {
							columnStats[indexNum].min = newMin;
							columnStats[indexNum].needsUpdate = true;
						}
					}

					if (!hasStaticMax) {
						const newMax = Math.max(columnStats[indexNum].max, value);
						if (newMax !== columnStats[indexNum].max) {
							columnStats[indexNum].max = newMax;
							columnStats[indexNum].needsUpdate = true;
						}
					}
				}
			}

			// Second pass ONLY for bar gauges that need updating
			// This is much faster since we skip non-gauge cells and only update what changed
			const tooltipMode = this._fields.bar_gauge_tooltip;
			const useMaxTooltip = tooltipMode === 0;
			const useSumTooltip = tooltipMode === 1;

			for (const rowObj of this.#visibleRows) {
				const tr = rowObj.row;
				const allTdsInRow = tr.children;

				for (let i = 0; i < allTdsInRow.length; i++) {
					const td = allTdsInRow[i];
					const gauge = td.querySelector('z-bar-gauge');
					if (!gauge) continue;

					const indexStr = td.getAttribute('column-id');
					if (indexStr == null) continue;

					const indexNum = parseInt(indexStr, 10);
					if (isNaN(indexNum)) continue;

					const cachedDef = columnDefCache.get(indexNum);
					if (!cachedDef) continue;

					const { staticMin, staticMax } = cachedDef;
					const stats = columnStats[indexNum];
					if (!stats) continue;

					const min = staticMin !== null ? staticMin : stats.min;
					const max = staticMax !== null ? staticMax : stats.max;
					const sum = stats.sum;

					if (min === undefined || max === undefined) continue;

					const bgValue = parseFloat(gauge.getAttribute('value'));

					// Update gauge attributes
					gauge.setAttribute('min', min);
					let formatted = null;
					if (useMaxTooltip) {
						const newTooltipValue = bgValue / max * 100;
						formatted = `${newTooltipValue.toFixed(3)} % of column max`;
						gauge.setAttribute('max', max);
					}
					else if (useSumTooltip) {
						const newTooltipValue = bgValue / sum * 100;
						formatted = `${newTooltipValue.toFixed(3)} % of column sum`;
						gauge.setAttribute('max', sum);
					}
					else {
						gauge.setAttribute('max', max);
					}

					// Only update hintbox if we calculated a new formatted value
					if (formatted !== null) {
						const hintAttr = td.hasAttribute('data-hintbox-html') ? 'data-hintbox-html' : 'data-hintbox-contents';
						const oldHint = td.getAttribute(hintAttr);
						const newHint = oldHint.replace(/>.*?</, `>${formatted}<`);
						td.setAttribute(hintAttr, newHint);
					}
				}
			}
		}

		// Filter selected items based on visible rows
		const selectedItemsBefore = [...this.#selected_items];
		this.#filterSelectedItems();

		if (this.#clearFiltersClickedWithSelections) {
			this.#selected_items = [{ itemid: this.#null_id, name: null }];
			this.#selected_hostid = this.#null_id;
			this.#selected_hostgroupid = this.#null_id;
			this.#clearFiltersClickedWithSelections = false;
		}
		else if (selectedItemsBefore.length > 0 && this.#selected_items.length === 0) {
			this.#selected_items = [{ itemid: this.#null_id, name: null }];
		}

		this.#totalRows = this.#visibleRows.length;
		this.#currentPage = 1;

		this.#removePaginationControls();
		if (this.#totalRows > this.#rowsPerPage) {
			this.#displayPaginationControls();
		}

		this.#values_table.setAttribute('aria-rowcount', this.#totalRows);

		if (this._fields.display_on_click && this.#displayButtonClicked) {
			this.#addHideButton();
		}

		if (updateDisplayNow) {
			if (this.#isUserInitiatedFilterChange) {
				this._contents.scrollTop = 0;
			}
			this.#updateDisplay(false, true, false);
		}

		this.allThs.forEach(th => {
			const filterIcon = th.querySelector('.filter-icon');
			if (filterIcon) {
				const columnId = this.#getStableColumnId(th);
				this.#updateFilterIconState(filterIcon, columnId);
			}
		});

		this.#refreshAllFilterPopups();

		const totalVisible = this.#visibleRows.length;
		const totalAll = this.#rowsArray.filter(r => !this.#isResetRow(r.row) && !this.#isFooterRow(r.row)).length;
		const activeFilterCount = this.#activeFilters.size;

		if (activeFilterCount > 0) {
			this.#announceLiveRegion(`Filters applied. Showing ${totalVisible} of ${totalAll} rows.`);
		}
		else {
			this.#announceLiveRegion(`Filters cleared. Showing all ${totalAll} rows.`);
		}

		this.checkAndRemarkSelected();

		this.#isUserInitiatedFilterChange = false;
	}

	cleanupDraggableState(popupId) {
		this.#draggableStates.delete(popupId);
		this.#popupIds.delete(popupId);
	}

	#cleanupAllPopups() {
		// Clean up all popups belonging to this widget instance
		this.#popupIds.forEach(popupId => {
			const popup = document.getElementById(popupId);
			if (popup) {
				// Clean up dropdown handlers before removing popup
				const filterLists = popup.querySelectorAll('.custom-select .list');
				filterLists.forEach(filterList => {
					if (filterList._closeDropdownHandler) {
						document.removeEventListener('click', filterList._closeDropdownHandler);
						delete filterList._closeDropdownHandler;
					}
				});

				// Clean up wheel event listeners
				const scrollContainer = popup.querySelector('.filter-popup-scroll-container');
				if (scrollContainer) {
					if (scrollContainer._wheelHandler) {
						scrollContainer.removeEventListener('wheel', scrollContainer._wheelHandler);
					}
					if (scrollContainer._documentWheelHandler) {
						document.removeEventListener('wheel', scrollContainer._documentWheelHandler);
					}

					const checkboxContainer = popup.querySelector('.filter-popup-checkboxes');
					if (checkboxContainer && checkboxContainer._wheelHandler) {
						checkboxContainer.removeEventListener('wheel', checkboxContainer._wheelHancdler);
					}
				}

				if (popup._trapFocus) {
					document.removeEventListener('keydown', popup._trapFocus, true);
					delete popup._trapFocus;
				}

				popup.remove();
			}
			this.#draggableStates.delete(popupId);
		});
		this.#popupIds.clear();

		// Clean up all filter tooltips belonging to this widget instance
		this.#filterTooltipIds.forEach(tooltipId => {
			const tooltip = document.getElementById(tooltipId);
			if (tooltip) {
				tooltip.remove();
			}
		});
		this.#filterTooltipIds.clear();
		this.#filterCheckboxTooltip = null;
	}

	#resetPopupToInitialState(popup) {
		const columnId = popup.dataset.columnId;
		const filterState = this.#getFilterState(columnId);

		if (!popup.dataset.initialState || !filterState) {
			return;
		}

		const initialState = JSON.parse(popup.dataset.initialState);

		filterState.search = initialState.search;
		filterState.checked = [...initialState.checked];
		filterState.type = initialState.type;

		// Update UI to match restore state
		const searchInput = popup.querySelector('input[type="text"]');
		const filterTypeSelect = popup.querySelector('.custom-select input[type="hidden"]');
		const filterTypeButton = popup.querySelector('.custom-select > button');

		if (searchInput) {
			searchInput.value = initialState.search;
			if (searchInput._handleInputFunction) {
				searchInput._handleInputFunction();
			}
		}

		if (filterTypeSelect) {
			filterTypeSelect.value = initialState.type;
		}

		if (filterTypeButton) {
			const filterTypeList = filterTypeButton.nextElementSibling;
			if (filterTypeList) {
				const matchingOption = Array.from(filterTypeList.querySelectorAll('li'))
					.find(li => li.dataset.value === initialState.type);

				if (matchingOption) {
					filterTypeButton.textContent = matchingOption.dataset.label;
				}
			}
		}

		if (popup._cancelCallbacks) {
			const {
				updateSummary,
				updateWarningIcon,
				updateClearFiltersButton,
				renderVisibleCheckboxes,
				toggleButton,
				getCurrentFilteredValues
			} = popup._cancelCallbacks;

			const currentFilteredValues = getCurrentFilteredValues();
			const isAllSelected = filterState.checked.length > 0 &&
				filterState.checked.length === currentFilteredValues.length;

			toggleButton.textContent = isAllSelected ? 'Uncheck All' : 'Select All';

			// Re-render UI
			updateSummary();
			updateWarningIcon();
			updateClearFiltersButton();
			renderVisibleCheckboxes();
		}
	}

	closeFilterPopup(e) {
		const clickedPopup = e.target.closest('.filter-popup');
		const clickedFilterIcon = e.target.closest('.filter-icon');

		if (!clickedPopup && !clickedFilterIcon) {
			// Restore initial state for any open popups before closing
			this.#popupIds.forEach(popupId => {
				const popup = document.getElementById(popupId);
				if (!popup) return;

				if (popup.style.display === 'flex') {
					this.#resetPopupToInitialState(popup);

					// Restore focus to the triggering icon
					if (popup._triggerElement) {
						popup._triggerElement.setAttribute('aria-expanded', 'false');
						// Only restore focus if the click wasn't on a focusable element
						// (so we don't steal focus unexpectedly)
						if (!e.target.matches('input, button, select, textarea, [tabindex]')) {
							popup._triggerElement.focus();
						}
					}
				}

				popup.style.display = 'none';
			});

			this._resumeUpdating();
		}
	}

	// ========== Draggable Handlers ========== //

	makeDraggable(popup, handle) {
		const popupId = popup.id;

		// Initialize draggable state for this popup
		this.#draggableStates.set(popupId, {
			isDragging: false,
			offsetX: 0,
			offsetY: 0
		});

		// Create bound handlers specific to this popup
		const boundMouseDown = (e) => this.handleMouseDownTi(e, popupId, popup, handle);

		// Store handlers so we can remove them later if needed
		handle._dragHandlers = {
			mouseDown: boundMouseDown
		};

		handle.addEventListener('mousedown', boundMouseDown);
	}

	handleMouseDownTi(e, popupId, popup, handle) {
		if (
			e.target.tagName === 'INPUT' ||
			e.target.tagName === 'SELECT' ||
			e.target.tagName === 'BUTTON' ||
			e.target.classList.contains('clear-btn') ||
			e.target.closest('.custom-select')
		) {
			return;
		}

		const state = this.#draggableStates.get(popupId);
		if (!state) return;

		state.isDragging = true;
		handle.style.cursor = 'grabbing';

		const rect = popup.getBoundingClientRect();
		state.offsetX = e.clientX - rect.left;
		state.offsetY = e.clientY - rect.top;

		document.body.style.userSelect = 'none';

		// Create bound handlers for this drag session
		const boundMouseMove = (e) => this.handleMouseMoveTi(e, popupId, popup);
		const boundMouseUp = (e) => this.handleMouseUpTi(e, popupId, handle, boundMouseMove, boundMouseUp);

		// Attach to document so they fire even when cursor leaves the popup
		document.addEventListener('mousemove', boundMouseMove);
		document.addEventListener('mouseup', boundMouseUp);
	}

	handleMouseMoveTi(e, popupId, popup) {
		const state = this.#draggableStates.get(popupId);
		if (!state || !state.isDragging) return;

		popup.style.left = `${e.clientX - state.offsetX}px`;
		popup.style.top = `${e.clientY - state.offsetY}px`;
	}

	handleMouseUpTi(e, popupId, handle, mouseMoveHandler, mouseUpHandler) {
		const state = this.#draggableStates.get(popupId);
		if (!state) return;

		state.isDragging = false;
		handle.style.cursor = 'grab';
		document.body.style.userSelect = '';

		// Remove the document listeners
		document.removeEventListener('mousemove', mouseMoveHandler);
		document.removeEventListener('mouseup', mouseUpHandler);
	}

	// ========== Column Freeze & Resize Methods ========== //

	/**
	 * Called once per setContents() cycle to wire up column right-click
	 * context menus and restore any persisted freeze state.
	 */
	#setupHeaderEnhancements() {
		this.allThs.forEach(th => {
			if (th.classList.contains('action-column')) return;

			th.addEventListener('contextmenu', (e) => {
				e.preventDefault();
				e.stopPropagation();
				this.#showColContextMenu(th, e.clientX, e.clientY);
			});
		});

		// Apply hidden column visibility synchronously — display:none does not
		// need offsetWidth so there is no reason to defer it.  Deferring causes
		// hidden column headers to flash visible for one paint frame on refresh.
		if (this.#hiddenColumns.size > 0) {
			this.#applyColumnVisibility();
		}

		// Restore frozen styles — deferred one frame so offsetWidth is accurate
		requestAnimationFrame(() => {
			this.#applyFrozenStyles();
		});
	}

	/** Toggle the frozen state of a column identified by its stableColumnId. */
	#toggleFreezeColumn(colId) {
		if (this.#frozenColumns.has(colId)) {
			this.#frozenColumns.delete(colId);
		}
		else {
			this.#frozenColumns.add(colId);
		}
		this.#applyFrozenStyles();
	}

	/**
	 * Apply or remove `position: sticky` and `left` offsets on all frozen
	 * <th> and <td> elements.  Safe to call multiple times; always starts
	 * by clearing previous state.
	 */
	#applyFrozenStyles() {
		if (!this.#values_table || !this.allThs?.length) return;

		// Build th → first-td-index mapping (colspan aware)
		const thTdStart = [];
		let tdCursor = 0;
		this.allThs.forEach(th => {
			thTdStart.push(tdCursor);
			tdCursor += parseInt(th.getAttribute('colspan') || '1', 10);
		});

		this.allThs.forEach(th => {
			th.classList.remove('col-frozen', 'col-frozen-last');
			th.style.removeProperty('left');
		});
		this.#values_table.querySelectorAll('td.col-frozen').forEach(td => {
			td.classList.remove('col-frozen', 'col-frozen-last');
			td.style.removeProperty('left');
		});

		if (this.#frozenColumns.size === 0) {
			// No frozen columns — remove the class so the loading spinner
			// is not obscured by our elevated thead/tfoot z-index rules
			this.#values_table.classList.remove('has-frozen-cols');
			return;
		}

		this.#values_table.classList.add('has-frozen-cols');

		// Identify which th indices are frozen (in DOM order)
		const frozenSet = new Set();
		this.allThs.forEach((th, i) => {
			if (this.#frozenColumns.has(this.#getStableColumnId(th))) {
				frozenSet.add(i);
			}
		});
		if (frozenSet.size === 0) return;

		const thWidths = this.allThs.map(th => th.offsetWidth);

		// Compute cumulative left offsets for sticky positioning
		// Each frozen column's left = sum of widths of all frozen columns to its left.
		const thLeft = new Map();
		let cumLeft = 0;
		this.allThs.forEach((th, i) => {
			if (frozenSet.has(i)) {
				thLeft.set(i, cumLeft);
				cumLeft += thWidths[i];
			}
		});

		const lastFrozenIdx = Math.max(...frozenSet);

		frozenSet.forEach(i => {
			const th = this.allThs[i];
			th.classList.add('col-frozen');
			th.style.left = `${thLeft.get(i)}px`;
			if (i === lastFrozenIdx) th.classList.add('col-frozen-last');
		});

		this.#values_table.querySelectorAll('tbody tr, tfoot tr').forEach(row => {
			const cells = Array.from(row.querySelectorAll('td'));
			if (!cells.length) return;

			frozenSet.forEach(thI => {
				const th = this.allThs[thI];
				const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
				const tdStart = thTdStart[thI];
				const left = thLeft.get(thI);
				const isLastFrozen = (thI === lastFrozenIdx);

				for (let c = 0; c < colspan; c++) {
					const td = cells[tdStart + c];
					if (!td) continue;

					td.classList.add('col-frozen');

					if (c === 0) {
						td.style.left = `${left}px`;
					}
					else {
						// Second td of a colspan pair (e.g. bar-gauge value cell):
						// sits immediately right of the first td
						const firstTd = cells[tdStart];
						td.style.left = `${left + (firstTd ? firstTd.offsetWidth : 0)}px`;
					}

					if (isLastFrozen && c === colspan - 1) {
						td.classList.add('col-frozen-last');
					}
				}
			});
		});
	}

	#showColContextMenu(th, clientX, clientY) {
		this.#hideColContextMenu();

		const colId    = this.#getStableColumnId(th);
		const isFrozen = this.#frozenColumns.has(colId);

		const pinSvg  = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M16 12V4h1V2H7v2h1v8l-2 2v2h5.2v6h1.6v-6H18v-2l-2-2z"/></svg>`;
		const unpinSvg = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M2 5.27 3.28 4 20 20.72 18.73 22l-7-7H5v-2l2-2V8.27L2 5.27zM16 12V4h1V2H7v2h1v3.73l8 8z"/></svg>`;

		const menu = document.createElement('div');
		menu.className = 'col-ctx-menu';
		this.#colCtxMenu = menu;

		const makeItem = (svgHtml, label, onClick) => {
			const item = document.createElement('div');
			item.className = 'col-ctx-menu-item';
			item.innerHTML = svgHtml + `<span>${label}</span>`;
			item.addEventListener('mousedown', e => e.stopPropagation());
			item.addEventListener('click', (e) => {
				e.stopPropagation();
				this.#hideColContextMenu();
				onClick();
			});
			return item;
		};

		menu.appendChild(makeItem(
			isFrozen ? unpinSvg : pinSvg,
			isFrozen ? 'Unfreeze column' : 'Freeze column',
			() => this.#toggleFreezeColumn(colId)
		));

		const sep = document.createElement('div');
		sep.className = 'col-ctx-menu-sep';
		menu.appendChild(sep);

		const hideSvg = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"><path d="M12 7c2.76 0 5 2.24 5 5 0 .65-.13 1.26-.36 1.83l2.92 2.92c1.51-1.26 2.7-2.89 3.43-4.75-1.73-4.39-6-7.5-11-7.5-1.4 0-2.74.25-3.98.7l2.16 2.16C10.74 7.13 11.35 7 12 7zM2 4.27l2.28 2.28.46.46C3.08 8.3 1.78 10.02 1 12c1.73 4.39 6 7.5 11 7.5 1.55 0 3.03-.3 4.38-.84l.42.42L19.73 22 21 20.73 3.27 3 2 4.27zM7.53 9.8l1.55 1.55c-.05.21-.08.43-.08.65 0 1.66 1.34 3 3 3 .22 0 .44-.03.65-.08l1.55 1.55c-.67.33-1.41.53-2.2.53-2.76 0-5-2.24-5-5 0-.79.2-1.53.53-2.2zm4.31-.78l3.15 3.15.02-.16c0-1.66-1.34-3-3-3l-.17.01z"/></svg>`;

		menu.appendChild(makeItem(
			hideSvg,
			'Hide column',
			() => {
				this.#hideColumn(colId);
				// Sync the visibility panel checkbox if the panel is currently open
				this.#syncVisibilityPanelCheckbox(colId, false);
			}
		));

		const columnVisibilitySvg = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
			<line x1="6" y1="4" x2="6" y2="20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity="0.3"/>
			<circle cx="6" cy="7" r="4" fill="currentColor" opacity="0.3"/>
			<circle cx="6" cy="7" r="3" fill="currentColor"/>
			<line x1="12" y1="4" x2="12" y2="20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity="0.3"/>
			<circle cx="12" cy="15" r="4" fill="currentColor" opacity="0.3"/>
			<circle cx="12" cy="15" r="3" fill="currentColor"/>
			<line x1="18" y1="4" x2="18" y2="20" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" opacity="0.3"/>
			<circle cx="18" cy="11" r="4" fill="currentColor" opacity="0.3"/>
			<circle cx="18" cy="11" r="3" fill="currentColor"/>
		</svg>`;

		menu.appendChild(makeItem(
			columnVisibilitySvg,
			'Column visibility menu',
			() => {
				setTimeout(() => this.#showColumnVisibilityPanel(th), 50);
			}
		));

		menu.style.left = '-9999px';
		menu.style.top = '-9999px';
		document.body.appendChild(menu);

		const { width: mw, height: mh } = menu.getBoundingClientRect();
		const left = Math.max(0, Math.min(clientX, window.innerWidth  - mw - 8));
		const top  = Math.max(0, Math.min(clientY, window.innerHeight - mh - 8));
		menu.style.left = `${left}px`;
		menu.style.top  = `${top}px`;

		const dismiss = (e) => {
			if (this.#colCtxMenu && !this.#colCtxMenu.contains(e.target)) {
				this.#hideColContextMenu();
				cleanup();
			}
		};
		const onKey = (e) => {
			if (e.key === 'Escape') {
				this.#hideColContextMenu();
				cleanup();
			}
		};
		const cleanup = () => {
			document.removeEventListener('mousedown', dismiss, true);
			document.removeEventListener('keydown', onKey);
		};

		setTimeout(() => {
			document.addEventListener('mousedown', dismiss, true);
			document.addEventListener('keydown', onKey);
		}, 0);
	}

	#hideColContextMenu() {
		if (this.#colCtxMenu) {
			this.#colCtxMenu.remove();
			this.#colCtxMenu = null;
		}
	}

	// Sync a single checkbox in the visibility panel (if open) and update
	// the master Select All state by firing a synthetic change event so the
	// panel's own handler (which calls updateSelectAll) does the rest.
	#syncVisibilityPanelCheckbox(colId, checked) {
		if (!this.#colVisibilityPanel) return;
		const cb = this.#colVisibilityPanel.querySelector(`#col-vis-${colId}`);
		if (!cb || cb.checked === checked) return;
		cb.checked = checked;
		cb.dispatchEvent(new Event('change', { bubbles: true }));
	}

	// ========== Cell Click and Selection Methods ========== //

	#handleCellClick(td, event=false) {
		if (event && event.target?.closest('.menu-btn')) {
			return;
		}

		const extBtn = event.target?.closest('.ext-btn');
		if (extBtn) {
			const href = extBtn.getAttribute('href');
			const target = extBtn.getAttribute('target') || '_self';
			window.open(href, target);
			return;
		}

		let tdClicked = td;
		const row = td.parentNode;

		// Get menu cells for this row
		let menuCells = this.#getMenuCells(row);

		// If not cached (shouldn't happen, but safety fallback), find it manually
		if (!menuCells || menuCells.length === 0) {
			const element = td.querySelector(this.#menu_selector) ||
				(this._isDoubleSpanColumn(td) && td.nextElementSibling?.querySelector(this.#menu_selector));

			if (!element) return;

			const dataset = JSON.parse(element.dataset.menu);
			// Rebuild minimal cache entry for this row
			menuCells = [{
				td: this._isDoubleSpanColumn(td) ? td.nextElementSibling : td,
				dataset: dataset,
				isNumericCellOfDoubleSpan: this._isDoubleSpanColumn(td),
				barGaugeTd: this._isDoubleSpanColumn(td) ? td : null
			}];

			// Update cache
			const metadata = this.#rowMetadata.get(row);
			if (metadata) {
				metadata.menuCells = menuCells;
			}
		}

		// Find the menu cell that matches the clicked td
		let cellInfo = menuCells.find(cell => cell.td === td || cell.barGaugeTd === td);

		if (!cellInfo) return;

		const dataset = cellInfo.dataset;

		const columnIndex = td.getAttribute('column-index');
		const columnIdx = Number.isFinite(parseInt(columnIndex)) ? parseInt(columnIndex) : null;
		const timePeriod = this._fields.columns[parseInt(columnIndex)]?.time_period;
		if (timePeriod && !('_reference' in timePeriod)) {
			this.#broadcastTimePeriod = timePeriod;
		}
		else if (timePeriod && '_reference' in timePeriod) {
			const fields_referred_data = this.getFieldsReferredData();
			const referredData = fields_referred_data?.get(`columns/${columnIndex}/time_period`);
			this.#broadcastTimePeriod = referredData?.value ?? false;
		}
		else {
			this.#broadcastTimePeriod = false;
		}

		if (dataset?.type === this.#dataset_item) {
			const tags = dataset.tags ? JSON.parse(dataset.tags) : [];

			const selectedItem = { itemid: dataset.itemid, name: dataset.name, tags: tags, columnIdx: columnIdx };
			const key = `${dataset.itemid}__${dataset.name}__${columnIdx ?? 'g'}`;
			const index = this.#selected_items.findIndex(
				item => `${item.itemid}__${item.name}__${item.columnIdx ?? 'g'}` === key
			);

			if (event && event.ctrlKey) {
				const before = this.#selected_items.length;
				this.#selected_items = this.#selected_items.filter(
					item => `${item.itemid}__${item.name}__${item.columnIdx ?? 'g'}` !== key
				);

				if (this.#selected_items.length === before) {
					this.#selected_items.push(selectedItem);
				}

				this.#collectSelectedColumnsTimePeriod();
			}
			else if (event && event.shiftKey) {
				this.#selectRange(tdClicked);
				this.#collectRangeTimePeriod(tdClicked);
			}
			else {
				const allMatch = this.#selected_items.length > 0 &&
					this.#selected_items.every(item => `${item.itemid}__${item.name}__${item.columnIdx ?? 'g'}` === key);

				if (index !== -1 && allMatch) {
					this.#selected_items = [{ itemid: this.#null_id, name: null }];
				}
				else {
					this.#selected_items = [selectedItem];
				}
			}

			this._markSelected(this.#dataset_item);
		}
		else if (dataset?.type === this.#dataset_host) {
			if (this.#selected_hostid === dataset.hostid) {
				this.#selected_hostid = this.#null_id;
			}
			else {
				this.#selected_hostid = dataset.hostid;
			}
			this._markSelected(this.#dataset_host);
			this.#broadcast(CWidgetsData.DATA_TYPE_HOST_ID, CWidgetsData.DATA_TYPE_HOST_IDS, this.#selected_hostid);
			if (this._fields.use_host_storage) {
				this.setReferenceInSession(this.#sessionKey, "hostids", this.#selected_hostid);
			}
		}
		else if (dataset?.type === this.#dataset_hostgroup) {
			// For mouse clicks event.target is the span; for keyboard nav via the grid
			// event.target is the td itself, so fall back to the one visible span.
			const clickedSpan = event?.target?.closest('[data-menu]')
				?? cellInfo.td.querySelector('.rme-hostgroup-span:not(.rme-hg-hidden)');
			if (!clickedSpan) return;

			let spanData;
			try {
				spanData = JSON.parse(clickedSpan.dataset.menu);
			}
			catch (e) { return; }

			const groupid = spanData.groupid;

			// Toggle: clicking the same group again deselects it
			if (this.#selected_hostgroupid === groupid) {
				this.#selected_hostgroupid = this.#null_id;
			}
			else {
				this.#selected_hostgroupid = groupid;
			}

			this.#promoteHostGroup(groupid);
			this.#markHostGroupSelected();
			this.#broadcast(
				CWidgetsData.DATA_TYPE_HOST_GROUP_ID,
				CWidgetsData.DATA_TYPE_HOST_GROUP_IDS,
				this.#selected_hostgroupid
			);
		}

		this.#lastClickedCell = tdClicked;
	}

	#selectRange(td) {
		if (!this.#lastClickedCell) return;

		// Check if lastClickedCell still exists in the current DOM
		if (!this.#lastClickedCell.parentNode || !document.body.contains(this.#lastClickedCell)) {
			this.#lastClickedCell = null;
			return;
		}

		const startIndex = this.#lastClickedCell.parentNode.rowIndex;
		const endIndex = td.parentNode.rowIndex;
		const columnIndex = this.#lastClickedCell.cellIndex;

		const start = Math.min(startIndex, endIndex);
		const end = Math.max(startIndex, endIndex);

		for (let i = start; i <= end; i++) {
			const row = this.#values_table.rows[i];

			// Skip if row doesn't exist (can happen with pagination)
			if (!row || !row.cells) continue;

			const cell = row.cells[columnIndex];

			// Skip if cell doesn't exist
			if (!cell) continue;

			// Get menu cells for this row
			const menuCells = this.#getMenuCells(row);
			if (!menuCells || menuCells.length === 0) continue;

			// Find the menu cell that matches this column
			const cellInfo = menuCells.find(c => c.td === cell || c.barGaugeTd === cell);
			if (!cellInfo) continue;

			const dataset = cellInfo.dataset;
			const tags = dataset.tags ? JSON.parse(dataset.tags) : [];
			const colIdx = Number.isFinite(parseInt(cell.getAttribute('column-index')))
				? parseInt(cell.getAttribute('column-index'))
				: null;
			const selectedItem = { itemid: dataset.itemid, name: dataset.name, tags: tags, columnIdx: colIdx };

			this.#selected_items.push(selectedItem);
		}
	}

	#mergeTimePeriodFromColumnIds(columnIdxs) {
		let minFrom   = null;
		let minFromTs = null;
		let maxTo     = null;
		let maxToTs   = null;

		for (const colId of columnIdxs) {
			const rawTimePeriod = this._fields.columns[colId]?.time_period;
			if (!rawTimePeriod) continue;

			let colTimePeriod;
			if (!('_reference' in rawTimePeriod)) {
				colTimePeriod = rawTimePeriod;
			}
			else {
				const fields_referred_data = this.getFieldsReferredData();
				const referredData = fields_referred_data?.get(`columns/${colId}/time_period`);
				colTimePeriod = referredData?.value ?? null;
			}

			if (!colTimePeriod) continue;

			// Evaluate the epoch ts only
			if (minFromTs === null || colTimePeriod.from_ts < minFromTs) {
				minFromTs = colTimePeriod.from_ts;
				minFrom   = colTimePeriod.from;
			}
			if (maxToTs === null || colTimePeriod.to_ts > maxToTs) {
				maxToTs = colTimePeriod.to_ts;
				maxTo   = colTimePeriod.to;
			}
		}

		this.#broadcastTimePeriod = minFromTs !== null
			? { from: minFrom, from_ts: minFromTs, to: maxTo, to_ts: maxToTs }
			: false;
	}

	#collectRangeTimePeriod(tdClicked) {
		if (!this.#lastClickedCell) return;

		const startIndex  = Math.min(this.#lastClickedCell.parentNode.rowIndex, tdClicked.parentNode.rowIndex);
		const endIndex    = Math.max(this.#lastClickedCell.parentNode.rowIndex, tdClicked.parentNode.rowIndex);
		const columnIndex = this.#lastClickedCell.cellIndex;

		// Start with column IDs already accumulated from prior ctrl+clicks
		const columnIdxs = new Set(
			this.#selected_items
				.filter(item => Number.isFinite(item.columnIdx))
				.map(item => item.columnIdx)
		);

		for (let i = startIndex; i <= endIndex; i++) {
			const row = this.#values_table.rows[i];
			if (!row?.cells) continue;

			const cell = row.cells[columnIndex];
			if (!cell) continue;

			const cellColumnIdx = cell.getAttribute('column-index');
			if (cellColumnIdx === null) continue;

			columnIdxs.add(parseInt(cellColumnIdx));
		}

		this.#mergeTimePeriodFromColumnIds(columnIdxs);
	}

	#collectSelectedColumnsTimePeriod() {
		const columnIdxs = new Set(
			this.#selected_items
				.filter(item => Number.isFinite(item.columnIdx))
				.map(item => item.columnIdx)
		);

		this.#mergeTimePeriodFromColumnIds(columnIdxs);
	}

	#recalculateBroadcastTimePeriod() {
		if (this.#selected_items.length === 0) {
			this.#broadcastTimePeriod = false;
			return;
		}

		// Collect all unique column indices from current selection
		const columnIds = new Set(
			this.#selected_items
				.filter(item => Number.isFinite(item.columnIdx))
				.map(item => item.columnIdx)
		);

		if (columnIds.size === 0) {
			this.#broadcastTimePeriod = false;
			return;
		}

		// For each column, resolve the time period the same way #handleCellClick does
		const resolvedPeriods = [];
		for (const colId of columnIds) {
			const timePeriod = this._fields.columns[colId]?.time_period;
			if (!timePeriod) continue;

			if (!('_reference' in timePeriod)) {
				resolvedPeriods.push(timePeriod);
			}
			else {
				const fields_referred_data = this.getFieldsReferredData();
				const referredData = fields_referred_data?.get(`columns/${colId}/time_period`);
				if (referredData?.value) {
					resolvedPeriods.push(referredData.value);
				}
			}
		}

		if (resolvedPeriods.length === 0) {
			this.#broadcastTimePeriod = false;
			return;
		}

		// If only one column selected, use directly; otherwise merge min/max
		if (resolvedPeriods.length === 1) {
			this.#broadcastTimePeriod = resolvedPeriods[0];
			return;
		}

		this.#mergeTimePeriodFromColumnIds(columnIds);
	}

	_markSelected(type, refresh = false) {
		// Early exit if nothing to mark
		if (type === this.#dataset_item && this.#selected_items.length === 0) {
			this.#clearAllHighlights(type);
			this.#broadcast(CWidgetsData.DATA_TYPE_ITEM_ID, CWidgetsData.DATA_TYPE_ITEM_IDS, this.#null_id);
			return;
		}

		if (type === this.#dataset_host && (!this.#selected_hostid || this.#selected_hostid === this.#null_id)) {
			this.#clearAllHighlights(type);
			this.#broadcast(CWidgetsData.DATA_TYPE_HOST_ID, CWidgetsData.DATA_TYPE_HOST_IDS, this.#null_id);
			return;
		}

		let hasItemMarking = false;
		let hasHostMarking = false;
		const tdsToMark = [];
		const nameTracking = new Set();
		const actualsFound = [];

		// Pre-build lookup sets ONCE
		const selectedItemKeys = type === this.#dataset_item
			? new Set(this.#selected_items.map(item => `${item.itemid}__${item.name}__${item.columnIdx ?? 'g'}`))
			: null;

		const selectedNames = type === this.#dataset_item
			? new Set(this.#selected_items.map(item => item.name))
			: null;

		const cellsToHighlight = type === this.#dataset_item
			? new Set()
			: (type === this.#dataset_host ? new Set() : null);

		// Single pass through visible rows
		for (const rowObj of this.#visibleRows) {
			const row = rowObj.row;
			const menuCells = this.#getMenuCells(row);

			if (!menuCells || menuCells.length === 0) continue;

			// Process each menu cell in this row
			for (const cellInfo of menuCells) {
				const { td, dataset } = cellInfo;

				// Handle host - check ALL host cells every time
				if (dataset.type === this.#dataset_host) {
					// Skip if we're processing items
					if (type === this.#dataset_item) continue;

					if (dataset.hostid === this.#selected_hostid) {
						hasHostMarking = true;
						cellsToHighlight.add(td);
					}
				}
				// Handle item marking
				else if (dataset.type === this.#dataset_item) {
					// Skip if we're processing hosts
					if (type === this.#dataset_host) continue;

					const cellColumnIndex = td.getAttribute('column-index') ?? 'g';
					const itemKey = `${dataset.itemid}__${dataset.name}__${cellColumnIndex}`;
					const isSelected = selectedItemKeys.has(itemKey);

					if (isSelected) {
						hasItemMarking = true;

						const tags = dataset.tags ? JSON.parse(dataset.tags) : [];
						actualsFound.push({
							itemid: dataset.itemid,
							name: dataset.name,
							tags: tags,
							columnIdx: Number.isFinite(parseInt(td.getAttribute('column-index')))
								? parseInt(td.getAttribute('column-index'))
								: null
						});

						cellsToHighlight.add(td);
					}

					const nameColKey = `${dataset.name}__${cellColumnIndex}`;
					if (selectedNames.has(dataset.name) && !nameTracking.has(nameColKey)) {
						tdsToMark.push(td);
						nameTracking.add(nameColKey);
					}
				}
			}
		}

		// Batch update cell styles
		this.#batchUpdateCellStyles(cellsToHighlight, type);

		// Handle broadcasts and post-processing
		if (type === this.#dataset_host && !hasHostMarking) {
			this.#broadcast(CWidgetsData.DATA_TYPE_HOST_ID, CWidgetsData.DATA_TYPE_HOST_IDS, this.#null_id);
		}

		if (type === this.#dataset_item) {
			if (!hasItemMarking) {
				if (tdsToMark.length > 0) {
					tdsToMark.forEach((td, index) => {
						const ctrlClickEvent = new MouseEvent('click', {
							bubbles: true,
							cancelable: true,
							ctrlKey: index !== 0,
							view: window
						});
						this.#handleCellClick(td, ctrlClickEvent);
					});
				}
				else if (this._fields.autoselect_first &&
						refresh &&
						this.#selected_items[0]['itemid'] !== this.#null_id) {
					this.#first_td_value_cell = null;

					for (const rowObj of this.#visibleRows) {
						const menuCells = this.#getMenuCells(rowObj.row);
						if (menuCells) {
							const firstItemCell = menuCells.find(cell => cell.dataset.itemid);
							if (firstItemCell) {
								this.#first_td_value_cell = firstItemCell.td;
								break;
							}
						}
					}

					if (this.#first_td_value_cell !== null) {
						this.#first_td_value_cell.click();
					}
					else {
						this.#broadcast(CWidgetsData.DATA_TYPE_ITEM_ID, CWidgetsData.DATA_TYPE_ITEM_IDS, this.#null_id);
					}
				}
				else {
					this.#broadcast(CWidgetsData.DATA_TYPE_ITEM_ID, CWidgetsData.DATA_TYPE_ITEM_IDS, this.#null_id);
				}
			}
			else {
				this.#selected_items = actualsFound;
				const itemsSelected = this.#processItemIds();
				this.#broadcast(CWidgetsData.DATA_TYPE_ITEM_ID, CWidgetsData.DATA_TYPE_ITEM_IDS, itemsSelected);
			}
		}
	}

	#batchUpdateCellStyles(cellsToHighlight, type) {
		const previousCells = type === this.#dataset_item
			? this.#highlightedCells
			: this.#highlightedHostCells;

		const bgColor = type === this.#dataset_item ? this.bg_color : this.host_bg_color;
		const fontColor = this.font_color;

		// Clear cells that shouldn't be highlighted anymore
		for (const td of previousCells) {
			if (!cellsToHighlight.has(td)) {
				const row = td.parentNode;
				const menuCells = this.#getMenuCells(row);
				if (menuCells && menuCells.length > 0) {
					const cellInfo = menuCells.find(c => c.td === td);
					if (cellInfo) this.#clearCellStyles(cellInfo);
				}
			}
		}

		// Highlight new cells
		for (const td of cellsToHighlight) {
			if (!previousCells.has(td)) {
				const row = td.parentNode;
				const menuCells = this.#getMenuCells(row);
				if (menuCells && menuCells.length > 0) {
					const cellInfo = menuCells.find(c => c.td === td);
					if (cellInfo) this.#applyCellStyles(cellInfo, bgColor, fontColor);
				}
			}
		}

		// Update tracking
		if (type === this.#dataset_item) {
			this.#highlightedCells = cellsToHighlight;
		}
		else {
			this.#highlightedHostCells = cellsToHighlight;
		}
	}

	#clearAllHighlights(type) {
		const cellSet = type === this.#dataset_item
			? this.#highlightedCells
			: this.#highlightedHostCells;

		for (const td of cellSet) {
			const row = td.parentNode;
			const menuCells = this.#getMenuCells(row);
			if (menuCells && menuCells.length > 0) {
				const cellInfo = menuCells.find(c => c.td === td);
				if (cellInfo) this.#clearCellStyles(cellInfo);
			}
		}

		cellSet.clear();
	}

	// Clears old host group span highlights then re-applies the gradient to every
	// span whose groupid matches #selected_hostgroupid across all visible rows.
	#markHostGroupSelected() {
		// Clear previously highlighted spans (safe even if they left the DOM)
		for (const span of this.#highlightedHostGroupSpans) {
			span.style.background = '';
			span.style.color = '';
			span.removeAttribute('aria-selected');
		}
		this.#highlightedHostGroupSpans.clear();

		if (!this.#selected_hostgroupid || this.#selected_hostgroupid === this.#null_id) {
			return;
		}

		// Walk visible rows and highlight every matching host-group span
		for (const rowObj of this.#visibleRows) {
			const menuCells = this.#getMenuCells(rowObj.row);
			for (const cellInfo of menuCells) {
				if (cellInfo.dataset?.type !== this.#dataset_hostgroup) continue;

				// The td may contain multiple [data-menu] spans (one per group)
				const spans = cellInfo.td.querySelectorAll('[data-menu]');
				for (const span of spans) {
					try {
						const spanData = JSON.parse(span.dataset.menu);
						if (spanData.groupid === this.#selected_hostgroupid) {
							span.style.background = 'linear-gradient(to right, #3a506b, #3d9e9c)';
							span.style.color = '#f2f2f2';
							span.setAttribute('aria-selected', 'true');
							this.#highlightedHostGroupSpans.add(span);
						}
					}
					catch (e) { /* skip malformed data-menu */ }
				}
			}
		}
	}

	// Applies visibility classes and injects/refreshes the "+N" overflow badge for
	// a single hostgroup td. Safe to call multiple times (re-runs after promotion).
	#buildHostGroupCell(td) {
		// Remove any stale badge from a previous build
		td.querySelector('.rme-hg-badge')?.remove();

		const spans = [...td.querySelectorAll('.rme-hostgroup-span')];
		if (spans.length <= this.#HG_VISIBLE_THRESHOLD) {
			spans.forEach(s => {
				s.classList.remove('rme-hg-hidden');
				this.#ensureVisibleSpanTruncation(s);
			});
			return;
		}

		spans.forEach((s, i) => {
			const visible = i < this.#HG_VISIBLE_THRESHOLD;
			s.classList.toggle('rme-hg-hidden', !visible);
			if (visible) {
				this.#ensureVisibleSpanTruncation(s);
			}
			else {
				// Restore full text when demoted so the popover shows the complete name
				const full = s.dataset.fullname || s.textContent;
				if (!s.dataset.fullname) s.dataset.fullname = full;
				s.textContent = full;
			}
		});

		const overflowCount = spans.length - this.#HG_VISIBLE_THRESHOLD;
		const overflowLabel = `Show ${overflowCount} more host group${overflowCount !== 1 ? 's' : ''}`;
		const badge = document.createElement('button');
		badge.type = 'button';
		badge.className = 'rme-hg-badge';
		badge.textContent = `+${overflowCount}`;
		badge.title = overflowLabel;
		badge.setAttribute('aria-haspopup', 'listbox');
		badge.setAttribute('aria-expanded', 'false');
		badge.setAttribute('aria-label', overflowLabel);
		td.appendChild(badge);
	}

	// Truncates a visible span's display text if it exceeds #HG_TRUNCATE_CHARS and
	// attaches a custom hover tooltip showing the full name. Safe to call repeatedly
	// — the data-fullname attribute is the source of truth; data-tooltipAttached
	// prevents duplicate event listeners across multiple promotion cycles.
	#ensureVisibleSpanTruncation(span) {
		// PHP sets data-fullname on the initial visible span; for a span being
		// promoted from hidden (where PHP stored only full textContent), seed it now.
		if (!span.dataset.fullname) {
			span.dataset.fullname = span.textContent;
		}
		const fullName = span.dataset.fullname;

		if (fullName.length > this.#HG_TRUNCATE_CHARS) {
			span.textContent = fullName.substring(0, this.#HG_TRUNCATE_CHARS) + '...';

			if (!span.dataset.tooltipAttached) {
				span.dataset.tooltipAttached = '1';
				if (!this.#cellHgTooltip) {
					this.#cellHgTooltip = this.#createTooltip();
				}
				const tooltip = this.#cellHgTooltip;
				span.addEventListener('mouseover', e => {
					tooltip.textContent = fullName;
					tooltip.style.opacity = '1';
					this.#positionTooltip(tooltip, e);
				});
				span.addEventListener('mousemove', e => {
					if (tooltip.style.opacity === '1') this.#positionTooltip(tooltip, e);
				});
				span.addEventListener('mouseout', () => {
					tooltip.style.opacity = '0';
				});
			}
		}
		else {
			span.textContent = fullName;
		}
	}

	// If the selected group was an overflow span (hidden), move it to the front of
	// the td and rebuild the cell so it becomes immediately visible without
	// requiring the user to open the popover again.
	// Spans already within the visible threshold are left in place.
	#promoteHostGroup(groupid) {
		if (!groupid || groupid === this.#null_id) return;

		for (const rowObj of this.#visibleRows) {
			const menuCells = this.#getMenuCells(rowObj.row);
			for (const cellInfo of menuCells) {
				if (cellInfo.dataset?.type !== this.#dataset_hostgroup) continue;

				const td = cellInfo.td;
				const spans = [...td.querySelectorAll('.rme-hostgroup-span')];
				if (spans.length <= this.#HG_VISIBLE_THRESHOLD) continue;

				const idx = spans.findIndex(s => {
					try { return JSON.parse(s.dataset.menu).groupid === groupid; }
					catch (e) { return false; }
				});

				// Only promote if the span was beyond the visible threshold
				if (idx >= this.#HG_VISIBLE_THRESHOLD) {
					td.insertBefore(spans[idx], spans[0]);
					this.#buildHostGroupCell(td);
				}
			}
		}
	}

	// Opens (or closes) the overflow popover anchored to the badge element.
	// isKeyboard should be true when triggered by Enter/Space so that the first
	// item highlight matches the input modality (focus-visible vs is-pre-hovered).
	#toggleHostGroupPopover(badge, td, isKeyboard = false) {
		// Close any open filter popups using direct internal cleanup rather than
		// simulating a cancel click. The cancel button handler has async focus
		// restoration (setTimeout) that refocuses the column header filter icon
		// to the right, causing a horizontal scroll jump after the badge opens.
		// #cleanupAllPopups does the same state reset synchronously with no
		// focus side effects. Must run first, before the toggle check below.
		this.#cleanupAllPopups();

		if (this.#hostGroupPopover && this.#hostGroupPopoverTd === td) {
			this.#closeHostGroupPopover();
			return;
		}
		this.#closeHostGroupPopover();

		const hiddenSpans = [...td.querySelectorAll('.rme-hostgroup-span.rme-hg-hidden')];
		if (hiddenSpans.length === 0) return;

		const popoverId = `rme-hg-popover-${td.id || Math.random().toString(36).slice(2)}`;

		const popover = document.createElement('div');
		popover.id = popoverId;
		popover.className = 'rme-hg-popover';
		popover.setAttribute('role', 'listbox');
		popover.setAttribute('aria-label', 'Host groups');

		// Add header
		const header = document.createElement('div');
		header.className = 'rme-hg-popover-header';
		header.textContent = 'Other host groups';
		popover.appendChild(header);

		// Create content container for scrollable items
		const content = document.createElement('div');
		content.className = 'rme-hg-popover-content';

		for (const realSpan of hiddenSpans) {
			let spanData;
			try { spanData = JSON.parse(realSpan.dataset.menu); }
			catch (e) { continue; }

			const item = document.createElement('div');
			item.className = 'rme-hg-popover-item';
			item.setAttribute('role', 'option');
			item.setAttribute('tabindex', '-1');
			item.textContent = realSpan.textContent;
			item.dataset.groupid = spanData.groupid;

			const isSelected = realSpan.getAttribute('aria-selected') === 'true';
			item.setAttribute('aria-selected', isSelected ? 'true' : 'false');
			if (isSelected) item.classList.add('is-selected');

			item.addEventListener('mouseenter', () => item.focus());

			item.addEventListener('click', e => {
				e.stopPropagation();
				const sourceTd = this.#hostGroupPopoverTd;
				realSpan.click();
				this.#closeHostGroupPopover();
				sourceTd?.querySelector('.rme-hg-badge')?.focus();
			});

			content.appendChild(item);
		}

		// Add content container to popover after all items
		popover.appendChild(content);

		popover.addEventListener('keydown', e => {
			// If the popover was mouse-opened, the first keystroke clears the
			// pre-hovered highlight so keyboard focus becomes the sole visual cue.
			popover.querySelector('.is-pre-hovered')?.classList.remove('is-pre-hovered');

			const items = [...content.querySelectorAll('[role="option"]')];
			const idx = items.indexOf(document.activeElement);

			switch (e.key) {
				case 'ArrowDown': {
					e.preventDefault();
					const next = items[(idx + 1) % items.length];
					next?.focus();
					next?.scrollIntoView({ block: 'nearest' });
					break;
				}
				case 'ArrowUp': {
					e.preventDefault();
					const prev = items[(idx - 1 + items.length) % items.length];
					prev?.focus();
					prev?.scrollIntoView({ block: 'nearest' });
					break;
				}
				case 'Enter':
				case ' ':
					e.preventDefault();
					items[idx]?.click();
					break;
				case 'Escape':
					e.preventDefault();
					this.#closeHostGroupPopover();
					badge.focus();
					break;
				case 'Tab':
					this.#closeHostGroupPopover();
					break;
			}
		});

		// Create the instant-hover tooltip; #attachTruncationTooltips wires it up
		// only to items whose text is actually truncated by the popover's max-width.
		const tooltip = this.#createTooltip();
		this.#hostGroupTooltip = tooltip;

		// Append popover before measuring so getBoundingClientRect is accurate.
		document.body.appendChild(popover);

		this.#attachTruncationTooltips(
			popover.querySelectorAll('.rme-hg-popover-item'),
			tooltip
		);

		// Smart flip: prefer below the badge, flip above if more room there.
		const badgeRect = badge.getBoundingClientRect();
		const popoverHeight = popover.getBoundingClientRect().height;
		const spaceBelow = window.innerHeight - badgeRect.bottom - 8;
		const spaceAbove = badgeRect.top - 8;

		if (popoverHeight > spaceBelow && spaceAbove > spaceBelow) {
			const constrainedHeight = Math.min(popoverHeight, spaceAbove);
			popover.style.maxHeight = `${constrainedHeight}px`;
			popover.style.top = `${badgeRect.top - constrainedHeight - 4}px`;
		}
		else {
			popover.style.top = `${badgeRect.bottom + 4}px`;
			if (popoverHeight > spaceBelow) {
				popover.style.maxHeight = `${spaceBelow}px`;
			}
		}
		popover.style.left = `${badgeRect.left}px`;

		badge.setAttribute('aria-expanded', 'true');
		badge.setAttribute('aria-controls', popoverId);

		this.#hostGroupPopover = popover;
		this.#hostGroupPopoverTd = td;
		this.#hostGroupPopoverBadge = badge;

		// Pause the widget refresh cycle while the popover is open. The
		// _resumeUpdating override ensures external callers (e.g. column filter)
		// can't prematurely lift this hold while the user is mid-selection.
		this.#hgPopoverPausing = true;
		this._pauseUpdating();

		// Focus the first item. For mouse-opened popovers, is-pre-hovered gives
		// a visual cue until the mouse moves (where :focus-visible doesn't fire).
		// For keyboard-opened popovers, :focus-visible handles the highlight.
		const firstItem = popover.querySelector('[role="option"]');
		if (firstItem) {
			firstItem.focus();
			if (!isKeyboard) {
				firstItem.classList.add('is-pre-hovered');
				popover.addEventListener('mousemove', () => {
					firstItem.classList.remove('is-pre-hovered');
				}, { once: true });
			}
		}

		setTimeout(() => {
			document.addEventListener('click', this.#hostGroupPopoverDismiss);
		}, 0);
	}

	// ── Shared instant-tooltip utilities ────────────────────────────────────────

	// Creates a positioned tooltip element and appends it to body.
	// Caller is responsible for removing it when the owning UI closes.
	#createTooltip() {
		const tooltip = document.createElement('div');
		tooltip.className = 'rme-hg-tooltip';
		document.body.appendChild(tooltip);
		return tooltip;
	}

	// Wires instant-hover tooltips onto a list of elements.
	// Only elements whose text is actually truncated (scrollWidth > clientWidth)
	// get live handlers; all elements get aria-label for screen readers.
	// Elements must already be in the DOM when this is called so that
	// scrollWidth measurements are accurate.
	#attachTruncationTooltips(elements, tooltip) {
		elements.forEach(el => {
			const text = el.textContent.trim();
			if (!text) return;
			el.setAttribute('aria-label', text);
			if (el.scrollWidth > el.clientWidth) {
				el.addEventListener('mouseover', e => {
					tooltip.textContent = text;
					tooltip.style.opacity = '1';
					this.#positionTooltip(tooltip, e);
				});
				el.addEventListener('mousemove', e => {
					if (tooltip.style.opacity === '1') this.#positionTooltip(tooltip, e);
				});
				el.addEventListener('mouseout', () => {
					tooltip.style.opacity = '0';
				});
			}
		});
	}

	#positionTooltip(tooltip, event) {
		const padX = 12;
		const padY = 20;
		// Off-screen first so the rect measurement doesn't affect layout
		tooltip.style.left = '-9999px';
		tooltip.style.top = '-9999px';
		const rect = tooltip.getBoundingClientRect();
		let left = event.clientX + padX;
		let top = event.clientY + padY;
		if (left + rect.width > window.innerWidth) {
			left = window.innerWidth - rect.width - padX;
		}
		if (top + rect.height > window.innerHeight) {
			top = window.innerHeight - rect.height - padY;
		}
		tooltip.style.left = `${left}px`;
		tooltip.style.top = `${top}px`;
	}

	#closeHostGroupPopover() {
		if (this.#hostGroupPopover) {
			this.#hostGroupPopover.remove();
			this.#hostGroupPopover = null;
			this.#hostGroupPopoverTd = null;
			this.#hostGroupPopoverBadge?.setAttribute('aria-expanded', 'false');
			this.#hostGroupPopoverBadge = null;
			this.#hostGroupTooltip?.remove();
			this.#hostGroupTooltip = null;
			document.removeEventListener('click', this.#hostGroupPopoverDismiss);
			this.#hgPopoverPausing = false;
			this._resumeUpdating();
		}
	}

	// Helper method to apply styles
	#applyCellStyles(cellInfo, bgColor, fontColor) {
		const { td, isNumericCellOfDoubleSpan, barGaugeTd } = cellInfo;
		td.setAttribute('aria-selected', 'true');

		if (isNumericCellOfDoubleSpan && barGaugeTd) {
			const tdWasHidden = td.style.display === 'none';
			const barGaugeWasHidden = barGaugeTd.style.display === 'none';

			td.style.background = barGaugeTd.style.backgroundColor = bgColor;
			td.style.color = barGaugeTd.style.color = fontColor;
			barGaugeTd.setAttribute('aria-selected', 'true');

			if (tdWasHidden) td.style.display = 'none';
			if (barGaugeWasHidden) barGaugeTd.style.display = 'none'
		}
		else {
			const wasHidden = td.style.display === 'none';
			td.style.background = bgColor;
			td.style.color = fontColor;
			if (wasHidden) td.style.display = 'none';
		}
	}

	// Help method to clear styles
	#clearCellStyles(cellInfo) {
		const { td, dataset, isNumericCellOfDoubleSpan, barGaugeTd } = cellInfo;
		td.setAttribute('aria-selected', 'false');

		// Use the correct ID based on cell type
		const id = dataset.type === this.#dataset_host ? dataset.hostid : dataset.itemid;
		const cell_key = `${id}_${td.getAttribute('id')}`;

		if (isNumericCellOfDoubleSpan && barGaugeTd) {
			barGaugeTd.setAttribute('aria-selected', 'false');
			const cachedStyle = this.#cssStyleMap.get(cell_key);
			if (cachedStyle !== undefined) {
				if (this._isBarGauge(barGaugeTd) || this._isSparkLine(barGaugeTd)) {
					const tdIsFrozen = td.classList.contains('col-frozen');
					const tdFrozenLeft = tdIsFrozen ? td.style.left : null;
					const tdWasHidden = td.style.display === 'none';

					const barIsFrozen = barGaugeTd.classList.contains('col-frozen');
					const barFrozenLeft = barIsFrozen ? barGaugeTd.style.left : null;
					const barGaugeWasHidden = barGaugeTd.style.display === 'none';

					td.style.cssText = cachedStyle;
					barGaugeTd.style.cssText = '';

					if (tdIsFrozen && tdFrozenLeft) td.style.left = tdFrozenLeft;
					if (barIsFrozen && barFrozenLeft) barGaugeTd.style.left = barFrozenLeft;

					if (tdWasHidden) td.style.display = 'none';
					if (barGaugeWasHidden) barGaugeTd.style.display = 'none'
				}
			}
		}
		else {
			const cachedStyle = this.#cssStyleMap.get(cell_key);
			if (cachedStyle !== undefined) {
				const isFrozen = td.classList.contains('col-frozen');
				const frozenLeft = isFrozen ? td.style.left : null;
				const wasHidden = td.style.display === 'none';
				
				td.style.cssText = cachedStyle;

				if (isFrozen && frozenLeft) td.style.left = frozenLeft;
				if (wasHidden) td.style.display = 'none';
			}
		}
	}

	// Block any external _resumeUpdating call while the host-group popover is
	// holding a pause — e.g. the column filter's cancel calling resume before
	// our popover is closed. _pauseUpdating is intentionally NOT overridden so
	// the existing code's pause/resume pairs stay perfectly balanced.
	_resumeUpdating() {
		if (this.#hgPopoverPausing) {
			return;
		}
		super._resumeUpdating();
	}

	checkAndRemarkSelected() {
		if (this.#selected_hostid !== null) {
			this.#broadcast(CWidgetsData.DATA_TYPE_HOST_ID, CWidgetsData.DATA_TYPE_HOST_IDS, this.#selected_hostid);
			this._markSelected(this.#dataset_host);
		}
		else if (this.#first_td_host_cell !== null && this._fields.autoselect_first) {
			this.#first_td_host_cell.click();
		}

		if (this.#selected_items.length > 0) {
			this.#recalculateBroadcastTimePeriod();
			this._markSelected(this.#dataset_item, true);
		}
		else if (this.#first_td_value_cell !== null && this._fields.autoselect_first) {
			this.#first_td_value_cell.click();
		}

		// Always re-evaluate host group visibility after a filter/refresh cycle.
		// #markHostGroupSelected only highlights spans present in #visibleRows, so
		// #highlightedHostGroupSpans.size tells us whether the group is currently
		// visible — mirrors how _markSelected uses hasHostMarking for hosts.
		if (this.#selected_hostgroupid !== null) {
			this.#promoteHostGroup(this.#selected_hostgroupid);
			this.#markHostGroupSelected();
			const broadcastId = this.#highlightedHostGroupSpans.size > 0
				? this.#selected_hostgroupid
				: this.#null_id;
			this.#broadcast(
				CWidgetsData.DATA_TYPE_HOST_GROUP_ID,
				CWidgetsData.DATA_TYPE_HOST_GROUP_IDS,
				broadcastId
			);
		}
	}

	// ========== Sorting Methods ========== //

	get _sortableRows() {
		return this.#rowsArray.filter(rowObj => {
			const row = rowObj.row;
			return !this.#isResetRow(row) && !this.#isFooterRow(row);
		});
	}

	#initializeColumnMetadata(columnIndex) {
		// Find the column by index to get its stable ID
		const th = this.allThs.find(t => t.id === String(columnIndex));
		if (!th) return null;

		const columnId = this.#getStableColumnId(th);

		// Try to get existing column data, or create it if it doesn't exist
		let columnInfo = this.#getColumnData(columnId);
		if (!columnInfo) {
			// Column wasn't initialize by filters yet - initialize it now
			columnInfo = this.#initializeColumn(th, columnIndex);
		}

		// If sort metadata already exists, return it
		if (columnInfo.sortMetadata) {
			return columnInfo.sortMetadata;
		}

		// Build new sort metadata
		const metadata = {
			allNumeric: true,
			values: new Map()
		};

		// Get sortable rows using the getter
		const sortableRows = this._sortableRows;

		// Single pass with early detection
		let nonNumericFound = false;
		const tempValues = [];

		for (const rowObj of sortableRows) {
			const row = rowObj.row;

			if (!nonNumericFound) {
				// Try numeric first
				const valueObj = this._getNumValue(row, columnIndex, true, true);

				if (valueObj.type === 'text') {
					nonNumericFound = true;
					metadata.allNumeric = false;

					// Reprocess all cached values
					for (const [cachedRow, cachedValueObj] of tempValues) {
						const correctedValueObj = this._getNumValue(cachedRow, columnIndex, true, false);
						const textValue = this._getTextValue(cachedRow, columnIndex);
						metadata.values.set(cachedRow, { valueObj: correctedValueObj, textValue });
					}

					// Process current row
					const correctedValueObj = this._getNumValue(row, columnIndex, true, false);
					const textValue = this._getTextValue(row, columnIndex);
					metadata.values.set(row, { valueObj: correctedValueObj, textValue });
				}
				else {
					// Still numeric, cache temporarily
					tempValues.push([row, valueObj]);
				}
			}
			else {
				// Already know it's not all numeric
				const valueObj = this._getNumValue(row, columnIndex, true, false);
				const textValue = this._getTextValue(row, columnIndex);
				metadata.values.set(row, { valueObj, textValue });
			}
		}

		// If all were numeric, transfer temp cache
		if (!nonNumericFound) {
			for (const [row, valueObj] of tempValues) {
				metadata.values.set(row, { valueObj, textValue: null });
			}
		}

		columnInfo.sortMetadata = metadata;
		return metadata;
	}

	// Invalidate cache when data changes
	#invalidateColumnMetadata(columnIndex = null) {
		if (columnIndex !== null) {
			const th = this.allThs.find(t => parseInt(t.id) === columnIndex);
			if (th) {
				const columnId = this.#getStableColumnId(th);
				const columnInfo = this.#getColumnData(columnId);
				if (columnInfo) {
					columnInfo.sortMetadata = null;
				}
			}
		}
		else {
			// Clear all sort metadata
			this.#columnData.forEach(columnInfo => {
				columnInfo.sortMetadata = null;
			});
		}
	}

	#sortTable(th, ascending, span, preserve = false) {
		this.allThs.forEach(t => {
			if (t !== th && !t.classList.contains('action-column')) {
				t.setAttribute('aria-sort', 'none');
			}
		});

		th.setAttribute('aria-sort', ascending ? 'ascending' : 'descending');

		// Store the stable column ID instead of just the th reference
		const stableColumnId = this.#getStableColumnId(th);

		this._sortTableRowsByColumn(th.id, ascending);
		th.dataset['sort'] = ascending ? 'asc' : 'desc';
		span.className = ascending ? 'arrow-up' : 'arrow-down';

		if (preserve) {
			this.#currentPage = 1;
		}

		this.#updateDisplay();

		// Store both the column ID and sort direction
		this.#lastSortState = {
			stableColumnId: stableColumnId,
			ascending: ascending
		};
	}

	_handleDateStr(x, regex) {
		var datematch = x.matchAll(regex);
		for (const match of datematch) {
			if (match.length > 0) {
				var epoch = new Date(match.input);
				return String(Math.floor(epoch.getTime() / 1000));
			}
		}

		return x;
	}

	_checkIfDate(x) {
		if (this._isNumeric(x)) {
			return x;
		}

		var uptime_reone = /^([0-9]+)\s*(days?,)\s*([0-9]{2}):([0-9]{2}):([0-9]{2})/g;
		var uptime_retwo = /^([0-9]{2}):([0-9]{2}):([0-9]{2})/g;
		var uptime_matchone = x.matchAll(uptime_reone);
		var uptime_matchtwo = x.matchAll(uptime_retwo);
		for (const match of uptime_matchone) {
			if (match.length > 0) {
				var days = parseInt(match[1]) * this.#seconds_per_day;
				var hours = parseInt(match[3]) * this.#seconds_per_hour;
				var mins = parseInt(match[4]) * this.#seconds_per_min;
				var uptime = days + hours + mins + parseInt(match[5]);
				return String(uptime);
			}
		}

		for (const match of uptime_matchtwo) {
			if (match.length > 0) {
				var hours = parseInt(match[1]) * this.#seconds_per_hour;
				var mins = parseInt(match[2]) * this.#seconds_per_min;
				var uptime = hours + mins + parseInt(match[3]);
				return String(uptime);
			}
		}

		if (x == 'Never') {
			return '0';
		}

		var date_reone = /^(Mon|Tue|Wed|Thus|Fri|Sat|Sun)\s+([0-9]{2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s*([0-9]{4})/g;
		x = this._handleDateStr(x, date_reone);
		if (this._isNumeric(x)) {
			return x;
		}

		var date_retwo = /^([0-9]{4})-([0-9]{2})-([0-9]{2})\s{1,}([0-9]{2}):([0-9]{2}):([0-9]{2})\s*(AM|PM)?/g;
		x = this._handleDateStr(x, date_retwo);
		if (this._isNumeric(x)) {
			return x;
		}

		var s_reone = /^(\-?\d*\.?\d*E?\-?\d*)(ms|y|M|d|h|m|s)\s{0,}(\d*\.?\d*)(ms|y|M|d|h|m|s){0,1}\s{0,}(\d*\.?\d*)(ms|y|M|d|h|m|s){0,1}/g;
		var s_retwo = /^< 1 ms/g;
		var s_matchone = x.matchAll(s_reone);
		var s_matchtwo = x.matchAll(s_retwo);
		for (const match of s_matchone) {
			if (match.length > 0) {
				var one = parseFloat(match[1]) * this.#sMultiplier.get(match[2]);
				var two = 0;
				if (match[3] && match[4]) {
					var two = parseFloat(match[3]) * this.#sMultiplier.get(match[4]);
				}

				var three = 0;
				if (match[5] && match[6]) {
					var three = parseFloat(match[5]) * this.#sMultiplier.get(match[6]);
				}

				var s = one + two + three;
				return String(s);
			}
		}

		for (const match of s_matchtwo) {
			if (match.length > 0) {
				return '0';
			}
		}

		return x;

	}

	_getNumValue(x, index, convert, allNumeric) {
		const cell = x.cells[index];
		if (!cell) {
			return { type: 'empty', value: '-1' };
		}

		// Try hintbox first (most common case for sortable numeric data)
		const hintboxContent = (cell.getAttribute('data-hintbox-html') ?? cell.getAttribute('data-hintbox-contents'));
		if (hintboxContent) {
			// Faster regex: directly capture the number
			const match = hintboxContent.match(/>([^<]+)</);
			if (match && match[1]) {
				const rawValue = match[1].trim();

				// Fast path: Check if it's numeric without additional parsing
				if (this._isNumeric(rawValue)) {
					return {
						type: 'number',
						value: parseFloat(rawValue)
					};
				}

				// Non-numeric hintbox content
				if (convert) {
					return {
						type: 'text',
						value: rawValue
					};
				}
			}
		}

		// Slow path: Only for cells without hintbox (headers, text columns, etc')
		x = cell.innerText;

		if (x === '') {
			return {
				type: convert && allNumeric ? 'number' : 'empty',
				value: convert && allNumeric ? '-1' : ''
			};
		}

		// Keep previous logic here for edge cases
		x = this._checkIfDate(x);

		if (this._isNumeric(x)) {
			return { type: 'number', value: x };
		}

		const splitx = x.split(' ');
		if (splitx.length === 2) {
			const numValue = splitx[0];
			const units_in_display = splitx[1];

			if (this._isNumeric(numValue)) {
				const multiplier = this.#Multiplier.get(units_in_display.charAt(0));
				return {
					type: 'number',
					value: multiplier ? parseFloat(numValue) * multiplier : numValue
				};
			}
		}
		else if (splitx.length === 1 && this._isNumeric(splitx[0])) {
			return { type: 'number', value: splitx[0] };
		}

		return { type: 'text', value: x.toString() };
	}

	_getTextValue(x, index) {
		try {
			return x.cells[index].innerText;
		}
		catch(err) {
			return '';
		}
	}

	_sortTableRowsByColumn(columnIndex, ascending) {
		// Get or initialize cached metadata for this column
		const columnMeta = this.#initializeColumnMetadata(columnIndex);

		// Get sortable rows using the getter
		const sortableRows = this._sortableRows;

		// Check if we need to refresh cached values (in case rows were added/modified by filters)
		const needsRefresh = sortableRows.some(rowObj =>
			!columnMeta.values.has(rowObj.row)
		);

		if (needsRefresh) {
			for (const rowObj of sortableRows) {
				if (!columnMeta.values.has(rowObj.row)) {
					const valueObj = this._getNumValue(rowObj.row, columnIndex, true, columnMeta.allNumeric);
					const textValue = columnMeta.allNumeric ? null : this._getTextValue(rowObj.row, columnIndex);

					columnMeta.values.set(rowObj.row, {
						valueObj,
						textValue
					});
				}
			}
		}

		// Sort sortableRows
		if (columnMeta.allNumeric) {
			// Numeric sort - fast path
			sortableRows.sort((a, b) => {
				const aCache = columnMeta.values.get(a.row);
				const bCache = columnMeta.values.get(b.row);

				const aVal = aCache.valueObj.value;
				const bVal = bCache.valueObj.value;

				return ascending ? aVal - bVal : bVal - aVal;
			});
		}
		else {
			// Text sort - use localeCompare
			sortableRows.sort((a, b) => {
				const aText = columnMeta.values.get(a.row).textValue;
				const bText = columnMeta.values.get(b.row).textValue;

				return ascending
					? aText.localeCompare(bText)
					: bText.localeCompare(aText);
			});
		}

		const resetRows = this.#rowsArray.filter(rowObj => this.#isResetRow(rowObj.row));
		const footerRows = this.#rowsArray.filter(rowObj => this.#isFooterRow(rowObj.row));

		this.#rowsArray = [...resetRows, ...sortableRows, ...footerRows];
		this.#updateVisibleRowsCache();
	}

	// ========== Display and Update Methods ========== //

	#updateVisibleRowsCache() {
		this.#visibleRows = this.#rowsArray.filter(rowObj => rowObj.status === 'display');
	}

	#updateDisplay(scrollToTop = false, updateFooter = false, firstRun = false, restoreScrollTop = null) {
		this.#values_table?.setAttribute('aria-busy', 'true');

		// Don't save on first run from setContents
		if (!scrollToTop && !firstRun) {
			this.#saveScrollPosition();
		}

		const maxPages = Math.ceil(this.#visibleRows.length / this.#rowsPerPage);

		if (this.#currentPage > maxPages) {
			this.#currentPage = 1;
		}

		const startIndex = (this.#currentPage - 1) * this.#rowsPerPage;
		const endIndex = Math.min(startIndex + this.#rowsPerPage, this.#visibleRows.length);
		const displayedRows = this.#visibleRows.slice(startIndex, endIndex);

		let blurAdded = false;
		if (!updateFooter && maxPages > 1 &&
				this.#values_table.querySelectorAll('z-bar-gauge').length > 0) {
			blurAdded = true;
			this.#parent_container.classList.add('is-loading', 'widget-blur');
		}

		setTimeout(() => {
			this.#values_table.tBodies[0].innerHTML = '';

			if (firstRun) {
				this.#rowsArray.forEach(({ row }) => {
					row.classList.remove('display-none');
				});
			}

			displayedRows.forEach(({ row }, index) => {
				// Footer rows live permanently in <tfoot> — never re-add to tbody
				if (this.#isFooterRow(row)) return;
				this.#values_table.tBodies[0].appendChild(row);
				const startIndex = (this.#currentPage - 1) * this.#rowsPerPage;
				row.setAttribute('aria-rowindex', startIndex + index + 1);
			});

			this.#resetRovingTabindex();

			this.#recalculateCanvasSize();
			this.#recalculateSvgSparklines();

			if (scrollToTop) {
				this._contents.scrollTop = 0;
				this.#scrollPosition = { top: 0, left: 0 };
			}

			this.#updatePageInfo(this.#paginationElement?.querySelector('span'));
			if (updateFooter) {
				this.updateTableFooter();
			}

			// Restore scroll position
			if (restoreScrollTop !== null) {
				this._contents.scrollTop = restoreScrollTop;
				this._contents.scrollLeft = this.#scrollPosition.left;
			}

			// Re-enable scroll tracking after everything is done
			if (firstRun) {
				this.#isUpdatingDisplay = false;
			}

			// Only restore for non-firstRun, non-scrollToTop calls
			if (!scrollToTop && !firstRun) {
				requestAnimationFrame(() => {
					requestAnimationFrame(() => {
						this._contents.scrollTop = this.#scrollPosition.top;
						this._contents.scrollLeft = this.#scrollPosition.left;
					});
				});
			}

			// Wait for custom elements to be ready
			const startTime = Date.now();
			if (blurAdded) {
				requestAnimationFrame(() => {
					const elapsed = Date.now() - startTime;
					if (elapsed < this.#SHADOW_DOM_RENDER_DELAY) {
						setTimeout(() => {
							this.#parent_container.classList.remove('is-loading', 'widget-blur');
						}, this.#SHADOW_DOM_RENDER_DELAY - elapsed);
					}
					else {
						this.#parent_container.classList.remove('is-loading', 'widget-blur');
					}
				});
			}

			if (this.#focusStateToRestore) {
				this.#restoreFocusState(this.#focusStateToRestore);
				this.#focusStateToRestore = null;
			}

			// Re-apply frozen column sticky styles after tbody has been rebuilt
			this.#applyFrozenStyles();

			this.#values_table?.setAttribute('aria-busy', 'false');
		}, 0);
	}

	updateTableFooter() {
		const footerRowObj = this.#rowsArray.find(rowObj => this.#isFooterRow(rowObj.row));

		if (!footerRowObj) {
			return;
		}

		const footerRow = footerRowObj.row;
		const footerCells = Array.from(footerRow.querySelectorAll('td'));

		const hasActionColumn = footerCells[0]?.classList.contains('action-column');
		const labelCellIndex = hasActionColumn ? 1 : 0;

		const defaultLabel = footerCells[labelCellIndex]?.textContent.trim() || '';
		const defaultMode = defaultLabel.startsWith('Total') ? 'sum' : 'average';

		// When the table is paginated the footer always reflects all visible
		// rows (not just the current page).  Append a suffix so users on
		// page 1 of N aren't misled into thinking it only covers the current page.
		// Use #visibleRows.length directly — #totalRows can lag behind filter
		// updates and would cause a stale label after filtering reduces the count.
		const isPaginated = this.#visibleRows.length > this.#rowsPerPage;
		const labelCell = footerCells[labelCellIndex];
		if (labelCell) {
			const baseLabel = defaultMode === 'sum' ? 'Total' : 'Average';
			labelCell.textContent = isPaginated ? `${baseLabel} (all pages)` : baseLabel;
		}

		footerCells.forEach((cell, colIndex) => {
			if (hasActionColumn && colIndex === 0) {
				return;
			}

			const label = cell.innerText.trim();

			let overrideIcon = cell.querySelector('.override-icon');
			let mode = defaultMode;
			if (overrideIcon) {
				const title = overrideIcon.getAttribute('title');
				if (title === 'Sum') mode = 'sum';
				else if (title === 'Average') mode = 'average';
			}

			if ((cell.querySelector('span') && cell.querySelector('span').textContent.trim() === '') || cell.querySelector('span') === null) {
				return;
			}

			const values = [];
			const unitsSet = new Set();
			this.#visibleRows.forEach(rowObj => {
				const td = rowObj.row.querySelectorAll('td')[colIndex];
				if (!td) return;
				const rawHtml = (td.getAttribute('data-hintbox-html') ?? td.getAttribute('data-hintbox-contents'));
				const unit = td.getAttribute('units') || '';
				if (!rawHtml) return;

				const match = rawHtml.match(/>([\d.\-eE+]+)</);
				if (!match) return;
				let rawValue = parseFloat(match[1]);
				if (isNaN(rawValue)) {
					if (mode === 'sum') rawValue = 0;
					else return;
				}

				values.push(rawValue);
				unitsSet.add(unit);
			});

			let result = 0;
			if (values.length > 0) {
				if (mode === 'sum') {
					result = values.reduce((acc, val) => acc + val, 0);
				}
				else {
					result = values.reduce((acc, val) => acc + val, 0) / values.length;
				}
			}

			const unit = unitsSet.size === 1 ? [...unitsSet][0] : null;
			const formatted = this.formatValuesWithUnit(result, unit);

			const span = cell.querySelector('span');
			if (span) {
				span.textContent = formatted;
			}
			else {
				const content = `<div><span>${formatted}${overrideIcon ? overrideIcon.outerHTML : ''}</span></div>`;
				cell.innerHTML = content;
			}

			const overrideIconSpan = span?.querySelector('.override-icon');
			if (overrideIcon && !overrideIconSpan) {
				span.innerHTML += overrideIcon.outerHTML;
			}
		});
	}

	#setupLiveRegion() {
		// Remove any existing one first
		const existing = this.#parent_container.querySelector('.filter-live-region');
		if (existing) existing.remove();

		const liveRegion = document.createElement('div');
		liveRegion.className = 'filter-live-region';
		liveRegion.setAttribute('aria-live', 'polite');
		liveRegion.setAttribute('aria-atomic', 'true');

		// Visually hidden but readable by screen readers
		liveRegion.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;';
		this.#parent_container.appendChild(liveRegion);
	}

	#resetRovingTabindex() {
		// Remove tabindex="0" from any cell that has it
		this.#values_table?.querySelectorAll('td.rme-cell[tabindex="0"]').forEach(cell => {
			cell.setAttribute('tabindex', '-1');
		});

		// Give it to the first visible cell
		const firstCell = this.#values_table?.querySelector('td.rme-cell');
		if (firstCell) {
			firstCell.setAttribute('tabindex', '0');
		}
	}

	#saveFocusState() {
		if (!this._target || !this.#values_table) return null;
		const focused = document.activeElement;
		if (!focused || !this._target.contains(focused)) return null;

		// td cell
		const td = focused.closest('td.rme-cell');
		if (td) {
			const row = td.parentElement;
			const rowIndex = Array.from(this.#values_table.querySelectorAll('tbody tr')).indexOf(row);
			const cellIndex = Array.from(row.children).indexOf(td);
			return { type: 'cell', rowIndex, cellIndex };
		}

		// sortable header text
		const headerSpan = focused.closest('.sortable-header-text');
		if (headerSpan) {
			const th = headerSpan.closest('th');
			if (th) return { type: 'header', columnId: this.#getStableColumnId(th) };
		}

		// filter icon
		const filterIcon = focused.closest('.filter-icon');
		if (filterIcon) {
			return { type: 'filterIcon', columnId: filterIcon.dataset.columnId };
		}

		// pagination button
		const paginationButton = focused.closest('.pagination-controls button');
		if (paginationButton) {
			return { type: 'paginationButton', label: paginationButton.textContent.trim() };
		}

		return null;
	}

	#restoreFocusState(savedState) {
		if (!savedState) return;

		switch (savedState.type) {
			case 'cell': {
				const rows = this.#values_table.querySelectorAll('tbody tr');
				// Try exact row first, fall back to last row if it no longer exists
				const row = rows[savedState.rowIndex] || rows[rows.length - 1];
				if (row) {
					const cell = row.children[savedState.cellIndex];
					if (cell) {
						cell.setAttribute('tabindex', '0');
						cell.focus();
					}
				}
				break;
			}
			case 'header': {
				const th = this.allThs.find(t => this.#getStableColumnId(t) === savedState.columnId);
				if (th) {
					const span = th.querySelector('.sortable-header-text');
					if (span) span.focus();
				}
				break;
			}
			case 'filterIcon': {
				const th = this.allThs.find(t => this.#getStableColumnId(t) === savedState.columnId);
				if (th) {
					const icon = th.querySelector('.filter-icon');
					if (icon) icon.focus();
				}
				break;
			}
			case 'paginationButton': {
				const buttons = this.#parent_container?.querySelectorAll('.pagination-controls button');
				if (buttons) {
					const button = Array.from(buttons).find(b => b.textContent.trim() === savedState.label);
					if (button) button.focus();
				}
				break;
			}
		}
	}

	#announceLiveRegion(message) {
		const liveRegion = this.#parent_container?.querySelector('.filter-live-region');
		if (liveRegion) {
			liveRegion.textContent = '';
			// Small delay ensures screen readers notice the change
			setTimeout(() => { liveRegion.textContent = message; }, 50);
		}
	}

	formatValuesWithUnit(value, unit) {
		if (!unit || unit.startsWith('!')) {
			if (Number.isInteger(value) || Number.isInteger(Math.round((value + Number.EPSILON) * 100) / 100)) {
				return unit ? value.toFixed(0) + ' ' + unit.slice(1) : value.toFixed(0);
			}
			return unit ? value.toFixed(2) + ' ' + unit.slice(1) : value.toFixed(2);
		}

		switch (unit) {
			case 'B':
				return this.formatBytes(value);
			case 's':
				return this.formatSecondsDuration(value);
			case 'uptime':
				return this.formatUptime(value);
			case '%':
				return value.toFixed(2) + " %";
			default:
				return this.formatSIUnit(value, unit);
		}
	}

	formatBytes(bytes) {
		const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
		let i = 0;
		while (bytes >= 1024 && i < units.length - 1) {
			bytes /= 1024;
			i++;
		}
		return `${bytes.toFixed(2)} ${units[i]}`;
	}

	formatSIUnit(val, unit) {
		const units = ['', 'K', 'M', 'G', 'T', 'P', 'E'];
		let i = 0;
		while (val >= 1000 && i < units.length - 1) {
			val /= 1000;
			i++;
		}
		return `${val.toFixed(2)} ${units[i]}${unit}`;
	}

	formatSecondsDuration(sec) {
		if (sec < 0.001) return "< 1 ms";
		const d = Math.floor(sec / (3600 * 24));
		const h = Math.floor((sec % (3600 * 24)) / 3600);
		const m = Math.floor((sec % 3600) / 60);
		const s = Math.floor(sec % 60);
		const ms = Math.round((sec % 1) * 1000);

		const parts = [];
		if (d) parts.push(`${d}d`);
		if (h) parts.push(`${h}h`);
		if (m && parts.length < 3) parts.push(`${m}m`);
		if (s && parts.length < 3) parts.push(`${s}s`);
		if (ms && parts.length < 3) parts.push(`${ms}ms`);

		return parts.slice(0, 3).join(" ");
	}

	formatUptime(sec) {
		const days = Math.floor(sec / (3600 * 24));
		const h = String(Math.floor((sec % (3600 * 24)) / 3600)).padStart(2, "0");
		const m = String(Math.floor((sec % 3600) / 60)).padStart(2, "0");
		const s = String(Math.floor(sec % 60)).padStart(2, "0");
		if (days > 0) {
			return `${days} days, ${h}:${m}:${s}`;
		}
		return `${h}:${m}:${s}`;
	}

	// ========== Lazy Loading Display Button Methods ========== //

	#displayShowButton() {
		// Remove any existing hide button first
		const existingHideButton = this.#parent_container?.querySelector('.widget-hide-button');
		if (existingHideButton) {
			existingHideButton.remove();
		}

		// Remove hide-button-container if it exists.
		const existingHideContainer = this.#parent_container?.querySelector('.hide-button-container');
		if (existingHideContainer) {
			existingHideContainer.remove();
		}

		// Clean up pagination if it has hide button class/structure
		const pagination = this.#parent_container?.querySelector('.pagination-controls');
		if (pagination) {
			const existingInner = pagination.querySelector('.pagination-inner');
			if (existingInner) {
				// Move children back to pagination
				while (existingInner.firstChild) {
					pagination.appendChild(existingInner.firstChild);
					existingInner.remove();
				}

				pagination.classList.remove('has-hide-button');
			}
		}

		const container = document.createElement('div');
		container.className = 'widget-show-container';

		const button = document.createElement('button');
		button.className = 'widget-show-button';
		button.textContent = 'Show data';
		button.title = 'Shows the table data if clicked';
		button.type = 'button';

		button.addEventListener('click', () => {
			// Change button state to loading
			button.disabled = true;
			button.style.cursor = 'wait';

			this.#displayButtonClicked = true;
			this._last_update_time = 0;
			this._startUpdating();
		});

		container.appendChild(button);

		// Add the button to the body
		const body = this._target.querySelector('.dashboard-grid-widget-body');
		if (body) {
			body.innerHTML = '';
			body.appendChild(container);
		}
	}

	#addHideButton() {
		if (!this.#parent_container) return;

		// Clean up ALL existing hide button elements first
		const existingHideButton = this.#parent_container?.querySelector('.widget-hide-button');
		if (existingHideButton) {
			existingHideButton.remove();
		}

		const existingHideContainer = this.#parent_container?.querySelector('.hide-button-container');
		if (existingHideContainer) {
			existingHideContainer.remove();
		}

		// Clean up any existing pagination-inner wrapper and class

		let pagination = this.#parent_container?.querySelector('.pagination-controls');
		if (pagination) {
			const existingInner = pagination.querySelector('.pagination-inner');
			if (existingInner) {
				// Move children back to pagination
				while (existingInner.firstChild) {
					pagination.appendChild(existingInner.firstChild);
				}
				existingInner.remove();
			}
			// Remove the class
			pagination.classList.remove('has-hide-button');
		}

		// Now create the hide button
		const hideButton = document.createElement('button');
		hideButton.className = 'widget-hide-button';
		hideButton.textContent = 'Hide data';
		hideButton.title = 'Hides the table data if clicked';
		hideButton.type = 'button';

		hideButton.addEventListener('click', () => {
			this.#displayButtonClicked = false;
			this.#cleanupAllPopups();

			// Call super to preserve widget structure, then show button
			super.setContents({
				body: '',
				messages: [],
				debug: null
			});

			if (this.#selected_hostid !== null && this.#selected_hostid !== this.#null_id) {
				this.#broadcast(CWidgetsData.DATA_TYPE_HOST_ID, CWidgetsData.DATA_TYPE_HOST_IDS, this.#null_id);
			}

			if (this.#selected_items.length > 0 && this.#selected_items[0].itemid !== this.#null_id) {
				this.#broadcast(CWidgetsData.DATA_TYPE_ITEM_ID, CWidgetsData.DATA_TYPE_ITEM_IDS, this.#null_id);
			}

			this.#removePaginationControls();
			this.#displayShowButton();
		});

		// Re-query pagination after cleanup (it might have been recreated)
		pagination = this.#parent_container?.querySelector('.pagination-controls');

		// Add hide button to appropriate container
		if (pagination) {
			// Add class to indicate hide button is present
			pagination.classList.add('has-hide-button');

			// Wrap pagination content in an inner container for centering
			const paginationInner = document.createElement('div');
			paginationInner.className = 'pagination-inner';

			// Move all existing children to inner container
			while (pagination.firstChild) {
				paginationInner.appendChild(pagination.firstChild);
			}

			// Add hide button first, then inner container
			pagination.appendChild(hideButton);
			pagination.appendChild(paginationInner);
		}
		else {
			// Create a pagination-style container for the button
			const buttonContainer = document.createElement('div');
			buttonContainer.className = 'hide-button-container';

			buttonContainer.appendChild(hideButton);
			this.#parent_container.appendChild(buttonContainer);
		}
	}

	// ========== Session Storage Methods ========== //

	getReferenceFromSession(key) {
		try {
			return sessionStorage.getItem(key);
		}
		catch (e) {
			console.error('Session storage access failed:', e);
			return null;
		}
	}

	setReferenceInSession(key, id_type, id) {
		try {
			CWidgetTableModuleRME.#hasManualSelection = true;

			let existing = this.getReferenceFromSession(key);
			let reference;

			if (existing) {
				reference = JSON.parse(existing);
				reference[id_type] = [id];
			}
			else {
				reference = {
					hostids: [],
					hostgroupids: [],
					itemids: []
				};
				reference[id_type] = [id];
			}

			sessionStorage.setItem(key, JSON.stringify(reference));
		}
		catch (e) {
			console.error('Session storage write failed:', e);
		}
	}

	// ========== Event Listener Management ========== //

	attachListeners() {
		document.addEventListener('click', this.closeFilterPopupHandler);
	}

	detachListeners() {
		document.removeEventListener('click', this.closeFilterPopupHandler);
	}

	// ========== Widget Lifecycle Methods ========== //

	_showPreloader() {
		const container = this._target.querySelector('.dashboard-grid-widget-container');

		if (this._hide_preloader_animation_frame !== null) {
			cancelAnimationFrame(this._hide_preloader_animation_frame);
			this._hide_preloader_animation_frame = null;
		}

		container.classList.add('is-loading', 'widget-blur');
		container.classList.remove('is-loading-fadein', 'delayed-15s');
	}

	_hidePreloader() {
		const container = this._target.querySelector('.dashboard-grid-widget-container');

		if (this._hide_preloader_animation_frame !== null) {
			return;
		}

		this._hide_preloader_animation_frame = requestAnimationFrame(() => {
			container.classList.remove('is-loading', 'widget-blur');
			this._hide_preloader_animation_frame = null;
		});
	}

	_schedulePreloader() {
		const container = this._target.querySelector(".dashboard-grid-widget-container");

		if (this._hide_preloader_animation_frame !== null) {
			cancelAnimationFrame(this._hide_preloader_animation_frame);
			this._hide_preloader_animation_frame = null;
		}

		container.classList.add('is-loading', 'widget-blur');
	}

	async promiseUpdate() {
		// Let the parent fetch the data
		await super.promiseUpdate();

		// At this point, core wants to hide the preloader, but we need to keep it visible
		// The preloader will be hidden automatically by core after this promise resolves

		// Add a small delay to ensure setContents processing completes
		// This prevents the preloader from hiding before filters/sorts are applied
		await new Promise(resolve => {
			// Wait for the next animation frame after setContents completes
			requestAnimationFrame(() => {
				requestAnimationFrame(() => {
					requestAnimationFrame(() => {
						resolve();
					});
				});
			});
		});
	}

	processUpdateResponse(response) {
		super.processUpdateResponse(response);
	}

	getUpdateRequestData() {
		const request_data = super.getUpdateRequestData();
		if (request_data?.fields?.groupids?.length === 1 && request_data.fields.groupids.includes(this.#null_id)) {
			request_data.fields.groupids = [];
		}
		if (request_data?.fields?.hostids?.length === 1 && request_data.fields.hostids.includes(this.#null_id)) {
			request_data.fields.hostids = [];
		}

		request_data.fields.display_button_clicked = this.#displayButtonClicked;

		return request_data;
	}

	setContents(response) {
		// Set session storage key for this dashboard
		if (!this.#sessionKey) {
			const dashboardId = this._dashboard?.dashboardid || 'default';
			this.#sessionKey = `widget_references_${dashboardId}`;
		}

		// Set flag to prevent scroll handler from interfering
		this.#isUpdatingDisplay = true;

		// Save scroll position BEFORE any processing
		this.#saveScrollPosition();

		// Restore focus to last focused cell
		this.#focusStateToRestore = this.#saveFocusState();

		this.#cleanupAllPopups();
		this.#hideColumnVisibilityPanel();

		if (this.#theme === null) {
			this.getTheme();
		}

		// Check if display_on_user_click is enabled
		if (this._fields.display_on_click) {
			if (!this.#displayButtonClicked) {
				setTimeout(() => {
					this.#clearDataStructures();
					super.setContents(response);
					this.#displayShowButton();
				}, 0);
				return;
			}
		}

		if (response.body.includes('no-data-message')) {
			setTimeout(() => {
				this.#clearDataStructures();
				this.#broadcast(CWidgetsData.DATA_TYPE_HOST_ID, CWidgetsData.DATA_TYPE_HOST_IDS, this.#null_id);
				this.#broadcast(CWidgetsData.DATA_TYPE_ITEM_ID, CWidgetsData.DATA_TYPE_ITEM_IDS, this.#null_id);
				super.setContents(response);
				this.#removePaginationControls();
			}, 0);
			return;
		}

		super.setContents(response);

		this.detachListeners();

		this.#values_table = this._target.getElementsByClassName('list-table').item(0);
		this.#values_table.setAttribute('role', 'grid');
		this.#values_table.setAttribute('aria-label', 'Data table');
		this.#parent_container = this.#values_table.closest('.dashboard-grid-widget-container');
		const allRows = Array.from(this.#values_table.querySelectorAll('tbody tr'));

		var colIndex = 0;

		this.allThs = Array.from(this.#values_table.querySelectorAll('th'));

		this.#first_td_value_cell = null;
		this.#first_td_host_cell = null;

		const newCssMap = new Map();

		let globalTdIndex = 0;

		// Build rowsArray and cache all metadata in a single pass
		this.#rowsArray = allRows.map((row, index) => {
			row.setAttribute('aria-rowindex', index + 1);
			const cells = row.querySelectorAll('td');
			const cellsByColumn = new Map();
			const menuCells = [];
			let isReset = false;
			let isFooter = false;
			let currentColumnId = 0;

			cells.forEach(cell => {
				// Set global ID
				cell.setAttribute('id', globalTdIndex);
				cell.setAttribute('tabindex', '-1');
				cell.classList.add('rme-cell');
				cell.setAttribute('role', 'gridcell');

				if (this._isBarGauge(cell) || this._isSparkLine(cell)) {
					cell.setAttribute('aria-label', 'Table visualization');
					cell.setAttribute('aria-hidden', 'true');
				}

				// Cache by column index
				cellsByColumn.set(currentColumnId, cell);

				// Check for menu data
				const element = cell.querySelector(this.#menu_selector);
				let key = globalTdIndex;

				if (element?.dataset.menu) {
					try {
						const dataset = JSON.parse(element.dataset.menu);
						const prevTd = cell.previousElementSibling;
						const isNumericCellOfDoubleSpan = prevTd && this._isDoubleSpanColumn(prevTd);

						menuCells.push({
							td: cell,
							dataset: dataset,
							isNumericCellOfDoubleSpan: isNumericCellOfDoubleSpan,
							barGaugeTd: isNumericCellOfDoubleSpan ? prevTd : null
						});

						// Track first clickable cells
						if (dataset.itemid) {
							this.#first_td_value_cell ??= cell;
							key = dataset.itemid;
						}
						else if (dataset.hostid) {
							this.#first_td_host_cell ??= cell;
							key = dataset.hostid;
						}
					}
					catch (error) {
						console.error('Failed to parse menu data:', error);
					}
				}

				// Cache CSS styles
				newCssMap.set(`${key}_${globalTdIndex}`, cell.style.cssText || '');

				// Check row type markers
				if (cell.querySelector('[reset-row]')) {
					isReset = true;
				}
				if (cell.hasAttribute('footer-row')) {
					isFooter = true;
				}

				const colspan = cell.hasAttribute('colspan') ? parseInt(cell.getAttribute('colspan')) : 1;
				currentColumnId += colspan;
				globalTdIndex++;
			});

			// Store metadata for this row
			this.#rowMetadata.set(row, {
				cellsByColumn,
				menuCells,
				isReset,
				isFooter
			});

			return {
				row,
				status: 'display'
			};
		});

		const firstFocusableCell = this.#values_table.querySelector('td.rme-cell');
		if (firstFocusableCell) {
			firstFocusableCell.setAttribute('tabindex', '0');
		}

		this.#cssStyleMap = newCssMap;

		// PHP pre-renders rme-hostgroup-span, rme-hg-hidden, and rme-hg-badge on
		// every refresh, so no per-cell JS setup is needed. Badge interaction is
		// handled by a single capture-phase delegation listener registered once on
		// the persistent widget container, covering both PHP-rendered and
		// JS-rebuilt (post-promotion) badges without any per-refresh DOM walk.
		if (!this.#hgDelegationSetup) {
			this.#hgDelegationSetup = true;

			// Prevent the browser's default mousedown behavior on the badge —
			// without this the browser focuses the button on mousedown (before our
			// click handler fires) and calls scrollIntoView, causing the page to
			// jump to the badge's position.
			this._target.addEventListener('mousedown', e => {
				if (e.target.closest('.rme-hg-badge')) {
					e.preventDefault();
				}
			}, true);

			this._target.addEventListener('click', e => {
				const badge = e.target.closest('.rme-hg-badge');
				if (!badge) return;
				e.stopPropagation();
				// Restore focus explicitly without triggering scroll — mousedown
				// preventDefault above suppressed the browser's auto-focus.
				badge.focus({ preventScroll: true });
				const td = badge.closest('td');
				if (td) this.#toggleHostGroupPopover(badge, td, e.detail === 0);
			}, true);
			this._target.addEventListener('keydown', e => {
				if (e.key !== 'Enter' && e.key !== ' ') return;
				const badge = e.target.closest('.rme-hg-badge');
				if (!badge) return;
				e.preventDefault();
				e.stopPropagation();
				const td = badge.closest('td');
				if (td) this.#toggleHostGroupPopover(badge, td, true);
			}, true);
		}

		// Attach custom tooltips to PHP-rendered visible spans whose names were
		// truncated (data-fullname present). Only long-named spans are touched —
		// rows with short group names produce zero matches so this stays fast.
		this.#values_table.querySelectorAll(
			'.rme-hostgroup-span:not(.rme-hg-hidden)[data-fullname]'
		).forEach(span => this.#ensureVisibleSpanTruncation(span));

		this.allThs.forEach((th) => {
			const colspan = th.hasAttribute('colspan') ? parseFloat(th.getAttribute('colspan')) : 1;
			th.id = colIndex + colspan - 1;
			colIndex = parseFloat(th.id) + 1;
			th.setAttribute('role', 'columnheader');
			th.setAttribute('scope', 'col');

			// Skip action column
			if (th.classList.contains('action-column')) {
				return;
			}

			// FIRST: Add the arrow span to the existing HTML
			th.innerHTML += `<span class="new-arrow" id="arrow"></span>`;
			th.setAttribute('style', `color: #4796c4; font-weight: bold;`);
			th.setAttribute('aria-sort', 'none');
			th.classList.remove('cursor-pointer');
		});

		// Wrap the text content before filter icons are added
		this.allThs.forEach((th) => {
			// Skip action column
			if (th.classList.contains('action-column')) {
				return;
			}

			// Check if we already wrapped it (in case of multiple updates)
			if (th.querySelector('.sortable-header-text')) {
				return;
			}

			// Collect all text nodes and elements that aren't filter icons or arrows
			const nodesToWrap = [];
			Array.from(th.childNodes).forEach(node => {
				// Skip filter icons and arrow spans
				if (node.nodeType === Node.ELEMENT_NODE) {
					if (node.classList.contains('filter-icon') ||
							node.classList.contains('new-arrow') ||
							node.id === 'arrow') {
						return; // Don't wrap these
					}
				}
				nodesToWrap.push(node);
			});

			if (nodesToWrap.length === 0) {
				return;
			}

			// Create wrapper span
			const textSpan = document.createElement('span');
			textSpan.className = 'sortable-header-text';
			textSpan.setAttribute('tabindex', '0');
			textSpan.setAttribute('role', 'button');

			// Move nodes into the wrapper
			nodesToWrap.forEach(node => {
				textSpan.appendChild(node.cloneNode(true));
				node.remove();
			});

			// Insert wrapper at the beginning of th
			th.insertBefore(textSpan, th.firstChild);
		});

		// Clear column metadata cache when data changes
		this.#invalidateColumnMetadata();

		// Set up resize handles and column right-click menus; restore
		// any frozen / width state that survived this setContents cycle.
		this.#setupHeaderEnhancements();

		this.#values_table.addEventListener('click', (event) => {
			if (event.target.closest('.filter-icon')) {
				return;
			}

			const target = event.target.closest('th') || event.target.closest('td');

			if (target && target.tagName === 'TH') {
				// Skip action column
				if (target.classList.contains('action-column')) {
					return;
				}

				// Only sort if the click was on the sortable text span
				const clickedTextSpan = event.target.closest('.sortable-header-text');
				if (!clickedTextSpan) {
					return; // Click was on th but not on the text
				}

				this.#th = target;
				const span = this.#getSetSpans(target);
				const ascending = !('sort' in target.dataset) || target.dataset.sort != 'asc';
				this.#sortTable(target, ascending, span);
			}
			else if (target && target.tagName === 'TD') {
				this.#handleCellClick(target, event);
			}
		});

		this.#values_table.addEventListener('keydown', (event) => {
			if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
				// Header sort
				const clickedTextSpan = event.target.closest('.sortable-header-text');
				if (clickedTextSpan) {
					const th = event.target.closest('th');
					if (!th || th.classList.contains('action-column')) return;

					event.preventDefault();
					this.#th = th;
					const span = this.#getSetSpans(th);
					const ascending = !('sort' in th.dataset) || th.dataset.sort !== 'asc';
					this.#sortTable(th, ascending, span);
					return;
				}

				// Cell click
				const td = event.target.closest('td');
				if (td) {
					event.preventDefault();
					event.stopPropagation();

					if (event.ctrlKey || event.metaKey || event.shiftKey) {
						const syntheticEvent = new MouseEvent('click', {
							bubbles: true,
							cancelable: true,
							ctrlKey: event.ctrlKey || event.metaKey,
							shiftKey: event.shiftKey
						});
						this.#handleCellClick(td, syntheticEvent);
					}
					else {
						td.click();
					}
				}
				return;
			}

			// ── Arrow key grid navigation
			const currentCell = event.target.closest('td, th');
			if (!currentCell) return;

			let targetCell = null;
			const currentRow = currentCell.parentElement;

			switch (event.key) {
				case 'ArrowRight': {
					targetCell = currentCell.nextElementSibling;
					break;
				}
				case 'ArrowLeft': {
					targetCell = currentCell.previousElementSibling;
					break;
				}
				case 'ArrowDown': {
					const nextRow = currentRow.nextElementSibling;
					if (nextRow) {
						const cellIndex = Array.from(currentRow.children).indexOf(currentCell);
						targetCell = nextRow.children[cellIndex];
					}
					break;
				}
				case 'ArrowUp': {
					const prevRow = currentRow.previousElementSibling;
					if (prevRow) {
						const cellIndex = Array.from(currentRow.children).indexOf(currentCell);
						targetCell = prevRow.children[cellIndex];
					}
					break;
				}
				case 'Home': {
					if (event.ctrlKey) {
						targetCell = this.#values_table.querySelector('td.rme-cell, span.sortable-header-text');
					}
					else {
						targetCell = currentRow.firstElementChild;
					}
					break;
				}
				case 'End': {
					if (event.ctrlKey) {
						const allCells = this.#values_table.querySelectorAll('td.rme-cell');
						targetCell = allCells[allCells.length - 1];
					}
					else {
						targetCell = currentRow.lastElementChild;
					}
					break;
				}
			}

			if (targetCell) {
				event.preventDefault();
				currentCell.setAttribute('tabindex', '-1');
				targetCell.setAttribute('tabindex', '0');
				targetCell.focus();
			}
		});

		this.#values_table.addEventListener('mousedown', (event) => {
			if (event.shiftKey) {
				event.preventDefault();
				event.stopPropagation();
			}
		});


		// Store existing filter states before recreating filters
		const existingColumnData = new Map();
		this.#columnData.forEach((columnInfo, columnId) => {
			existingColumnData.set(columnId, {
				filterState: { ...columnInfo.filterState },
				columnType: columnInfo.columnType
			});
		});

		this.#createColumnFilters();

		// Restore filter states after recreation
		existingColumnData.forEach((savedData, columnId) => {
			const columnInfo = this.#getColumnData(columnId);
			if (columnInfo) {
				columnInfo.filterState = savedData.filterState;
				if (savedData.columnType) {
					columnInfo.columnType = savedData.columnType;
				}
				// Invalidate cached sorted values - data has changed
				columnInfo.cachedSortedValues = null;
			}
		});

		// Update the popup UI elements to reflect the restored state
		existingColumnData.forEach((savedData, columnId) => {
			const filterState = savedData.filterState;
			const popupId = `${this.#values_table.id}-${this._widgetid}-popup-${columnId}`;
			const popup = document.getElementById(popupId);
			if (popup) {
				const searchInput = popup.querySelector('input[type="text"]');
				if (searchInput) {
					searchInput.value = filterState.search || '';
				}

				const filterTypeSelect = popup.querySelector('.custom-select input[type="hidden"]');
				const filterTypeButton = popup.querySelector('.custom-select > button');
				if (filterTypeSelect && filterTypeButton) {
					filterTypeSelect.value = filterState.type;
					const filterTypeList = filterTypeButton.nextElementSibling;
					if (filterTypeList) {
						const matchingOption = Array.from(filterTypeList.querySelectorAll('li'))
							.find(li => li.dataset.value === filterState.type);
						if (matchingOption) {
							filterTypeButton.textContent = matchingOption.dataset.label;
						}
					}
				}
			}
		});

		// Validate and clean up filter states based on current data
		this.#columnData.forEach((columnInfo, columnId) => {
			const filterState = columnInfo.filterState;
			// Skip if no checkbox selections
			if (!filterState.checked || filterState.checked.length === 0) {
				return;
			}

			// Find the column
			const th = this.allThs.find(t => this.#getStableColumnId(t) === columnId);
			if (!th) {
				// Column doesn't exist anymore, clear the filter
				this.#columnData.delete(columnId);
				this.#activeFilters.delete(columnId);
				return;
			}

			// Collect all available values in this column
			const availableValues = new Set();
			const columnIndex = parseInt(th.id);

			this.#rowsArray.forEach(rowObj => {
				const tr = rowObj.row;
				if (this.#isResetRow(tr) || this.#isFooterRow(tr)) return;

				const td = this.#getCellByColumnId(tr, columnIndex);
				if (td) {
					const value = this.#extractCellValue(td);
					if (value) {
						availableValues.add(value.toLowerCase());
					}
				}
			});

			// Check which of the selected values still exist
			const validChecked = filterState.checked.filter(checkedValue =>
				availableValues.has(checkedValue)
			);

			// If none of the checked values exist anymore, clear the filter
			if (validChecked.length === 0) {
				filterState.checked = [];
				filterState.search = '';
				this.#activeFilters.delete(columnId);

				// Update the filter icon to reflect cleared state
				const filterIcon = th.querySelector('.filter-icon');
				if (filterIcon) {
					this.#updateFilterIconState(filterIcon, columnId);
				}
			}
			else if (validChecked.length !== filterState.checked.length) {
				// Some values still exist, keep only those
				filterState.checked = validChecked;
			}
		});

		// Check if we have active filters
		const hasActiveFilters = existingColumnData.size > 0 &&
			Array.from(existingColumnData.values()).some(
				savedData => savedData.filterState.checked.length > 0 || savedData.filterState.search !== ''
			);

		// If we have active filters, apply them BEFORE showing the table
		if (hasActiveFilters) {
			this.#applyAllFilters(false); // <-- This applies filters SYNCHRONOUSLY
		}

		this.#updateVisibleRowsCache();

		// Apply sort BEFORE displaying (if a sort was previously active)
		if (this.#lastSortState !== null) {
			// Find the column by stable ID instead of position
			const previousSortedTh = this.allThs.find(
				th => this.#getStableColumnId(th) === this.#lastSortState.stableColumnId
			);

			if (previousSortedTh) {
				const span = this.#getSetSpans(previousSortedTh);
				const ascending = this.#lastSortState.ascending;

				// Sort the rowsArray directly without calling #sortTable to avoid the display update
				this._sortTableRowsByColumn(previousSortedTh.id, ascending);
				previousSortedTh.dataset['sort'] = ascending ? 'asc' : 'desc';
				span.className = ascending ? 'arrow-up' : 'arrow-down';
			}
			else {
				// Column no longer exists (e.g., system column was removed)
				this.#lastSortState = null;
			}
		}

		// NOW set up display AFTER filters AND sort are applied

		// Move footer rows to <tfoot> for reliable sticky-bottom behavior.
		// tBodies[0].innerHTML = '' in #updateDisplay clears tbody but never
		// touches tfoot, so footer rows survive every pagination/filter/sort
		// cycle automatically.  updateTableFooter() uses DOM element references
		// from #rowsArray and doesn't care whether the element is in tbody or tfoot.
		const footerRowObjs = this.#rowsArray.filter(rowObj => this.#isFooterRow(rowObj.row));
		if (footerRowObjs.length > 0) {
			let tfoot = this.#values_table.querySelector('tfoot');
			if (!tfoot) {
				tfoot = document.createElement('tfoot');
				this.#values_table.appendChild(tfoot);
			}
			footerRowObjs.forEach(rowObj => tfoot.appendChild(rowObj.row));
			this.#values_table.classList.add('sticky-footer');
		}

		this.#setupStickyHeaderFooterSelection();

		this.#totalRows = this.#visibleRows.length;
		this.#updateDisplay(false, true, true, this.#scrollPosition.top);

		this.#removePaginationControls();
		if (this.#totalRows > this.#rowsPerPage) {
			this.#displayPaginationControls();
		}

		this.#values_table.setAttribute('aria-rowcount', this.#totalRows);
		this.#values_table.setAttribute('aria-colcount', this.allThs.length);

		this.closeFilterPopupHandler = this.closeFilterPopup.bind(this);
		this.attachListeners();

		if (this._fields.use_host_storage && CWidgetTableModuleRME.#hasManualSelection) {
			let references = this.getReferenceFromSession(this.#sessionKey);
			if (references) {
				let reference_session = JSON.parse(references);
				if (reference_session['hostids']) {
					this.#selected_hostid = reference_session['hostids'][0];
				}
			}
		}

		this.#setupLiveRegion();

		this.checkAndRemarkSelected();

		// Add hide button if the feature is configured call directly, no
		if (this._fields.display_on_click && this.#displayButtonClicked) {
			this.#addHideButton();
		}

		// Setup scroll tracking and restore position
		this.#setupScrollTracking();
	}

	onResize() {
		if (this._state === WIDGET_STATE_ACTIVE) {
			this.#recalculateSvgSparklines();
		}
	}

	onDestroy() {
		// Clean up scroll tracking
		this.#cleanupScrollTracking();

		// Clean up sticky header/footer selection handlers
		this.#cleanupStickyHeaderFooterSelection();

		// Clean up column context menu if open
		this.#hideColContextMenu();

		// Clean up column visibility panel if open
		this.#hideColumnVisibilityPanel();

		// Clean up all popups and tooltips for this widget instance
		this.#cleanupAllPopups();

		// Detach event listeners
		this.detachListeners();

		super.onDestroy();
	}

	getActionsContextMenu({can_copy_widget, can_paste_widget}) {
		const menu = super.getActionsContextMenu({can_copy_widget, can_paste_widget});

		if (this.isEditMode()) {
			return menu;
		}

		let menu_actions = null;

		for (const search_menu_actions of menu) {
			if ('label' in search_menu_actions && search_menu_actions.label === t('Actions')) {
				menu_actions = search_menu_actions;
				break;
			}
		}

		if (menu_actions === null) {
			menu_actions = {
				label: t('Actions'),
				items: []
			};

			menu.unshift(menu_actions);
		}

		menu_actions.items.push({
			label: t('Download as csv'),
			disabled: !this.#rowsArray,
			clickCallback: () => {
				this.exportTableRowsToCSV();
			}
		});

		menu_actions.items.push({
			label: t('Column visibility'),
			disabled: !this.allThs?.length,
			clickCallback: () => {
				// Small delay so the actions menu closes before the panel opens
				setTimeout(() => this.#showColumnVisibilityPanel(), 50);
			}
		});

		return menu;
        }

	// ========== Column Visibility Methods ========== //

	/**
	 * Show the column visibility panel anchored inside the widget container.
	 * Columns are listed with checkboxes — checked = visible, unchecked = hidden.
	 * A search input appears when there are more than 8 columns so users can
	 * quickly filter the list.
	 */
	#showColumnVisibilityPanel(anchorElement = null) {
		this.#hideColumnVisibilityPanel();

		const panel = document.createElement('div');
		panel.className = 'col-visibility-panel';
		panel.id = `col-visibility-panel-${this._widgetid}`;
		this.#colVisibilityPanel = panel;

		// Track if we've already paused for this panel session
		let isPaused = false;

		const ensurePaused = () => {
			if (!isPaused) {
				this._pauseUpdating();
				isPaused = true;
			}
		};

		// Add mousedown handler to the panel itself to prevent event propagation
		// and re-pause updating if something tries to resume it
		panel.addEventListener('mousedown', (e) => {
			e.stopPropagation();
			ensurePaused();
		});

		// Also add click handler for extra protection
		panel.addEventListener('click', (e) => {
			e.stopPropagation();
			ensurePaused();
		});

		const header = document.createElement('div');
		header.className = 'col-visibility-header';

		const title = document.createElement('span');
		title.className = 'col-visibility-title';
		title.textContent = 'Column visibility';
		header.appendChild(title);

		const closeBtn = document.createElement('button');
		closeBtn.className = 'col-visibility-close';
		closeBtn.setAttribute('aria-label', 'Close column visibility panel');
		closeBtn.textContent = '\u2715';
		closeBtn.addEventListener('click', () => this.#hideColumnVisibilityPanel());
		header.appendChild(closeBtn);
		panel.appendChild(header);

		// Search input (only when > 8 columns)
		const visibleThs = this.allThs.filter(th => !th.classList.contains('action-column'));
		let searchInput = null;

		if (visibleThs.length > 8) {
			const searchWrapper = document.createElement('div');
			searchWrapper.className = 'col-visibility-search-wrapper';

			searchInput = document.createElement('input');
			searchInput.type = 'text';
			searchInput.placeholder = 'Search columns…';
			searchInput.className = 'col-visibility-search';
			searchInput.setAttribute('aria-label', 'Search columns');

			searchInput.addEventListener('input', () => {
				const term = searchInput.value.toLowerCase();
				panel.querySelectorAll('.col-visibility-row').forEach(row => {
					const label = row.querySelector('label').textContent.toLowerCase();
					row.style.display = label.includes(term) ? '' : 'none';
				});
			});

			searchInput.addEventListener('mousedown', (e) => {
				e.stopPropagation();
				ensurePaused();
			});

			searchInput.addEventListener('focus', () => {
				ensurePaused();
			});

			searchWrapper.appendChild(searchInput);
			panel.appendChild(searchWrapper);
		}

		// Select All / Unselect All control
		// Sits below the search input (when present) and above the column list.
		// When a search term is active it only operates on visible rows.
		// Uses the native indeterminate checkbox state for mixed selections.
		const selectAllRow = document.createElement('div');
		selectAllRow.className = 'col-visibility-selectall-row';
		selectAllRow.setAttribute('role', 'group');

		const selectAllCheckbox = document.createElement('input');
		selectAllCheckbox.type = 'checkbox';
		selectAllCheckbox.id = `col-vis-selectall-${this._widgetid}`;
		selectAllCheckbox.setAttribute('aria-label', 'Show or hide all visible columns');

		const selectAllLabel = document.createElement('label');
		selectAllLabel.htmlFor = `col-vis-selectall-${this._widgetid}`;
		selectAllLabel.textContent = 'All columns';
		selectAllLabel.className = 'col-visibility-selectall-label';

		selectAllRow.appendChild(selectAllCheckbox);
		selectAllRow.appendChild(selectAllLabel);
		panel.appendChild(selectAllRow);

		const list = document.createElement('div');
		list.className = 'col-visibility-list';

		// Helper: get column rows currently visible in the list
		const getVisibleRows = () =>
			Array.from(list.querySelectorAll('.col-visibility-row'))
				.filter(r => r.style.display !== 'none');

		// Update the master checkbox state from individual checkboxes
		const updateSelectAll = () => {
			const visibleRows = getVisibleRows();
			const checkedCount = visibleRows.filter(
				r => r.querySelector('input[type="checkbox"]').checked
			).length;

			if (checkedCount === 0) {
				selectAllCheckbox.checked = false;
				selectAllCheckbox.indeterminate = false;
				selectAllLabel.textContent = 'All columns';
			}
			else if (checkedCount === visibleRows.length) {
				selectAllCheckbox.checked = true;
				selectAllCheckbox.indeterminate = false;
				selectAllLabel.textContent = 'All columns';
			}
			else {
				selectAllCheckbox.checked = false;
				selectAllCheckbox.indeterminate = true;
				selectAllLabel.textContent = `${checkedCount} of ${visibleRows.length} visible`;
			}
		};

		visibleThs.forEach(th => {
			const colId = this.#getStableColumnId(th);
			const isHidden = this.#hiddenColumns.has(colId);

			const row = document.createElement('div');
			row.className = 'col-visibility-row';

			const checkbox = document.createElement('input');
			checkbox.type = 'checkbox';
			checkbox.checked = !isHidden;
			checkbox.id = `col-vis-${colId}`;
			checkbox.setAttribute('aria-label', `Toggle visibility of ${this.#extractColumnName(th)}`);

			const label = document.createElement('label');
			label.htmlFor = `col-vis-${colId}`;
			label.textContent = this.#extractColumnName(th) || `Column ${th.id}`;

			// Suspended-filter indicator — CSS-drawn two-bar icon, no glyph
			const indicator = document.createElement('span');
			indicator.className = 'col-visibility-filter-indicator';
			indicator.setAttribute('aria-label', 'This column has a suspended filter');
			indicator.title = 'Suspended filter — will be restored when column is unhidden';

			const hasSuspendedFilter = () => {
				const fs = this.#getFilterState(colId);
				return fs && ((fs.search && fs.search.trim() !== '') || (fs.checked && fs.checked.length > 0));
			};

			indicator.style.display = (isHidden && hasSuspendedFilter()) ? '' : 'none';
			label.appendChild(indicator);

			checkbox.addEventListener('change', () => {
				ensurePaused();

				if (checkbox.checked) {
					this.#showColumn(colId);
					indicator.style.display = 'none';
				}
				else {
					this.#hideColumn(colId);
					indicator.style.display = hasSuspendedFilter() ? '' : 'none';
				}
				updateSelectAll();
			});

			row.appendChild(checkbox);
			row.appendChild(label);
			list.appendChild(row);
		});

		panel.appendChild(list);

		// Wire up search to also refresh the master checkbox state
		if (searchInput) {
			searchInput.addEventListener('input', () => updateSelectAll());
		}

		// Wire up the master checkbox — batched for performance.
		// All #hiddenColumns mutations happen first, then a single
		// #applyColumnVisibility() and one conditional #applyAllFilters() call.
		selectAllCheckbox.addEventListener('change', () => {
			ensurePaused();

			const visibleRows = getVisibleRows();
			const shouldShow = selectAllCheckbox.checked;
			let filtersAffected = false;

			visibleRows.forEach(row => {
				const cb = row.querySelector('input[type="checkbox"]');
				const colId = cb.id.replace('col-vis-', '');
				const indicator = row.querySelector('.col-visibility-filter-indicator');

				if (shouldShow && !cb.checked) {
					cb.checked = true;
					this.#hiddenColumns.delete(colId);

					// If column had a suspended filter, re-activate it
					const fs = this.#getFilterState(colId);
					if (fs && (fs.search?.trim() !== '' || fs.checked?.length > 0)) {
						filtersAffected = true;
					}

					if (indicator) indicator.style.display = 'none';
				}
				else if (!shouldShow && cb.checked) {
					cb.checked = false;
					this.#hiddenColumns.add(colId);

					// Suspend any active filter on this column
					if (this.#activeFilters.has(colId)) {
						filtersAffected = true;
					}

					if (indicator) {
						const fs = this.#getFilterState(colId);
						indicator.style.display = (fs && (fs.search?.trim() !== '' || fs.checked?.length > 0))
							? '' : 'none';
					}
				}
			});

			// Single DOM pass for all column changes
			this.#applyColumnVisibility();

			// One filter re-run if any active filters were suspended or restored
			if (filtersAffected) {
				this.#applyAllFilters(true);
			}

			// Snap to clean state — never leave indeterminate after explicit click
			selectAllCheckbox.indeterminate = false;
			selectAllLabel.textContent = 'All columns';
		});

		// Initialize the master checkbox state from current column states
		updateSelectAll();

		// Position: fixed, anchored to top-right of widget container
		// Append to document.body (not the container) so we don't disturb
		// the container's layout or overflow behavior.
		panel.style.visibility = 'hidden';
		document.body.appendChild(panel);

		// Panel is now in the DOM (visibility:hidden still participates in layout)
		// so scrollWidth measurements on labels are accurate.
		this.#colVisTooltip = this.#createTooltip();
		this.#attachTruncationTooltips(
			list.querySelectorAll('label'),
			this.#colVisTooltip
		);

		const panelRect = panel.getBoundingClientRect();
		const padding = 8;

		let top, left;

		if (anchorElement) {
			// Position near the anchor element (e.g., the clicked column header)
			const anchorRect = anchorElement.getBoundingClientRect();

			// Try to position below and to the right of the anchor
			top = anchorRect.bottom + padding;
			left = anchorRect.left;

			// Check horizontal bounds first
			if (left + panelRect.width > window.innerWidth - padding) {
				left = anchorRect.right - panelRect.width;
				// If still off screen, align to window right edge
				if (left < padding) {
					left = window.innerWidth - panelRect.width - padding;
				}
			}

			// Ensure left never goes negative or too far left
			left = Math.max(padding, Math.min(left, window.innerWidth - panelRect.width - padding));

			// Check vertical bounds
			if (top + panelRect.height > window.innerHeight - padding) {
				top = window.innerHeight - panelRect.height - padding;
			}

			// Ensure top never goes negative or too far up
			top = Math.max(padding, top);
		}
		else {
			// Default positioning: top-right of widget container
			const containerRect = this.#parent_container.getBoundingClientRect();

			top = containerRect.top + padding;
			left = containerRect.right + padding;

			if (left + panelRect.width > window.innerWidth - padding) {
				// Not enough room to the right - anchor inside top-right instead
				left = containerRect.right - panelRect.width - padding;
			}

			// Keep within viewport vertically
			top = Math.max(padding, Math.min(top, window.innerHeight - panelRect.height - padding));
		}

		panel.style.top  = `${top}px`;
		panel.style.left = `${left}px`;
		panel.style.visibility = 'visible';

		// Make the panel draggable using the existing filter-popup drag infrastructure
		this.makeDraggable(panel, header);

		// Override the drag handlers to ensure pause state is maintained
		const originalMouseDown = header._dragHandlers?.mouseDown;
		if (originalMouseDown) {
			header.removeEventListener('mousedown', originalMouseDown);

			const protectedMouseDown = (e) => {
				ensurePaused();
				originalMouseDown(e);
			};

			header.addEventListener('mousedown', protectedMouseDown);
			header._dragHandlers.mouseDown = protectedMouseDown;
		}

		// Move focus into the panel so keyboard users can navigate immediately.
		// Prefer the search input if present, otherwise the close button.
		requestAnimationFrame(() => {
			(searchInput ?? closeBtn).focus();
			ensurePaused();
		});

		ensurePaused();

		const dismiss = (e) => {
			if (this.#colVisibilityPanel && !this.#colVisibilityPanel.contains(e.target)) {
				this.#hideColumnVisibilityPanel();
				cleanup();
			}
		};
		const onKey = (e) => {
			if (e.key === 'Escape') {
				this.#hideColumnVisibilityPanel();
				cleanup();
			}
		};
		const cleanup = () => {
			document.removeEventListener('mousedown', dismiss, true);
			document.removeEventListener('keydown', onKey);
		};

		setTimeout(() => {
			document.addEventListener('mousedown', dismiss, true);
			document.addEventListener('keydown', onKey);
		}, 0);
	}

	#hideColumnVisibilityPanel() {
		if (this.#colVisibilityPanel) {
			this.#draggableStates.delete(this.#colVisibilityPanel.id);
			this.#colVisibilityPanel.remove();
			this.#colVisibilityPanel = null;
			this.#colVisTooltip?.remove();
			this.#colVisTooltip = null;

			// Return focus to the actions menu button, with fallback
			const actionsButton = this.#parent_container?.querySelector('.dashboard-grid-widget-actions .js-widget-action');
			if (actionsButton) {
				actionsButton.focus();
			}
			else {
				// Fallback: try to focus the first focusable element in the widget
				const firstFocusable = this.#parent_container?.querySelector('button, [tabindex="0"]');
				if (firstFocusable) {
					firstFocusable.focus();
				}
			}
		}
		this._resumeUpdating();
	}

	/**
	 * Hide a column: add to #hiddenColumns and suspend any active filter.
	 * Preserve the full filter state — search text, checkboxes, filter type —
	 * so it is restored exactly when the column is unhidden.
	 */
	#hideColumn(colId) {
		this.#hiddenColumns.add(colId);

		// Re-run filters — #applyAllFilters will now skip this column since
		// it is in #hiddenColumns, effectively suspending its filter.
		// filterState is left intact so it is restored on unhide.
		const filterState = this.#getFilterState(colId);
		const hadActiveFilter = filterState &&
			((filterState.search && filterState.search.trim() !== '') ||
			 (filterState.checked && filterState.checked.length > 0));

		if (hadActiveFilter) {
			this.#applyAllFilters(true);
		}

		this.#applyColumnVisibility();
	}

	/**
	 * Show a column: remove from #hiddenColumns and restore any previously
	 * suspended filter if the filter state has any active criteria.
	 */
	#showColumn(colId) {
		this.#hiddenColumns.delete(colId);

		// Restore the filter if the column had one when it was hidden
		const filterState = this.#getFilterState(colId);
		if (filterState) {
			const hasSearch  = filterState.search && filterState.search.trim() !== '';
			const hasChecked = filterState.checked && filterState.checked.length > 0;
			if (hasSearch || hasChecked) {
				this.#activeFilters.add(colId);
				this.#applyAllFilters(true);
			}
		}

		this.#applyColumnVisibility();
	}

	/**
	 * Apply hidden/visible state to ALL rows in #rowsArray (not just DOM-visible
	 * ones).  This is critical for pagination — off-page rows are detached from
	 * the DOM but still live in #rowsArray.  By stamping their cells before they
	 * are ever appended, we avoid stale display:none surviving a hide→unhide cycle.
	 */
	#applyColumnVisibility() {
		if (!this.#values_table || !this.allThs?.length) return;

		// Build th → first-td-index mapping (colspan aware)
		const thTdStart = [];
		let tdCursor = 0;
		this.allThs.forEach(th => {
			thTdStart.push(tdCursor);
			tdCursor += parseInt(th.getAttribute('colspan') || '1', 10);
		});

		// Apply to headers first (these are always in the DOM)
		this.allThs.forEach((th, i) => {
			if (th.classList.contains('action-column')) return;
			const colId = this.#getStableColumnId(th);
			th.style.display = this.#hiddenColumns.has(colId) ? 'none' : '';
		});

		// Apply to every row in #rowsArray — including off-page detached rows
		this.#rowsArray.forEach(rowObj => {
			const cells = Array.from(rowObj.row.querySelectorAll('td'));
			this.allThs.forEach((th, i) => {
				if (th.classList.contains('action-column')) return;
				const colId  = this.#getStableColumnId(th);
				const hide   = this.#hiddenColumns.has(colId);
				const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
				const tdStart = thTdStart[i];
				for (let c = 0; c < colspan; c++) {
					const td = cells[tdStart + c];
					if (td) td.style.display = hide ? 'none' : '';
				}
			});
		});

		// Apply to tfoot rows (footer lives in tfoot, not rowsArray)
		this.#values_table.querySelectorAll('tfoot tr').forEach(row => {
			const cells = Array.from(row.querySelectorAll('td'));
			this.allThs.forEach((th, i) => {
				if (th.classList.contains('action-column')) return;
				const colId  = this.#getStableColumnId(th);
				const hide   = this.#hiddenColumns.has(colId);
				const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
				const tdStart = thTdStart[i];
				for (let c = 0; c < colspan; c++) {
					const td = cells[tdStart + c];
					if (td) td.style.display = hide ? 'none' : '';
				}
			});
		});

		// Recalculate frozen styles — hidden columns affect left offsets
		this.#applyFrozenStyles();

		// Sparklines must be told their new width after column visibility changes
		this.#recalculateSvgSparklines();
	}

	// ========== CSV Export Methods ========== //

	exportTableRowsToCSV(filename = 'export.csv') {
		if (!this.#rowsArray || this.#rowsArray.length === 0 ||
				!this.#visibleRows || this.#visibleRows.length === 0) {
			this.#showCustomAlert('There is no data to download to CSV', 'CSV Download Status');
			return;
		}

		// Check if all columns are hidden
		const nonActionColumns = this.allThs.filter(th => !th.classList.contains('action-column'));
		const allColumnsHidden = nonActionColumns.length > 0 &&
		                         nonActionColumns.every(th => this.#hiddenColumns.has(this.#getStableColumnId(th)));

		if (allColumnsHidden) {
			this.#showCustomAlert('All columns are hidden. At least one column must be visible.', 'CSV Download Status');
			return;
		}

		const displayRows = this.#visibleRows.map(item => item.row);

		if (displayRows.length === 0) {
			this.#showCustomAlert('No table data is current visible due to active filters', 'CSV Download Status');
			return;
		}

		// Build map of visualization column indices from header structure
		const vizIndices = this.buildVisualizationColumnMap();

		const baseHeaders = this.getHeaders();

		const columnUnits = this.collectUnitsPerColumn(displayRows, vizIndices);

		const headers = this.addUnitsToHeaders(baseHeaders, columnUnits);

		const dataRows = displayRows.map(row => this.extractRowData(row, vizIndices).data);

		const allData = [headers, ...dataRows];

		const csvContent = this.arrayToCSV(allData);

		this.downloadCSV(csvContent, filename);
	}

	getHeaders() {
		const headers = [];

		this.allThs.forEach(th => {
			// Skip hidden columns in CSV export
			if (this.#hiddenColumns.has(this.#getStableColumnId(th))) return;

			let headerText = '';

			const clonedTh = th.cloneNode(true);

			const filterIcon = clonedTh.querySelector('.filter-icon');
			const arrow = clonedTh.querySelector('.new-arrow');
			if (filterIcon) filterIcon.remove();
			if (arrow) arrow.remove();

			const spanWithTitle = clonedTh.querySelector('span[title]');
			if (spanWithTitle) {
				headerText = spanWithTitle.getAttribute('title');
			}
			else {
				headerText = clonedTh.textContent.trim();
			}

			headers.push(headerText);
		});

		return headers;
	}

	buildVisualizationColumnMap() {
		const vizIndices = new Set();
		let tdIndex = 0;

		// Analyze the header row to find columns with colspan > 1
		this.allThs.forEach((th) => {
			const colspan = parseInt(th.getAttribute('colspan') || '1', 10);
			const isHidden = this.#hiddenColumns.has(this.#getStableColumnId(th));

			// If colspan is 2, the first td cell is the visualization (skip it)
			if (colspan === 2) {
				if (!isHidden) vizIndices.add(tdIndex);
				tdIndex += 2;
			}
			else {
				if (isHidden) vizIndices.add(tdIndex); // treat as skip
				tdIndex += 1;
			}
		});

		return vizIndices;
	}

	extractRowData(rowElement, vizIndices) {
		const data = [];
		const units = [];
		const cells = rowElement.querySelectorAll('td');

		cells.forEach((cell, index) => {
			// Skip sparklines and bar gauges
			if (this._isSparkLine(cell) || this._isBarGauge(cell)) {
				return;
			}

			// Skip if this index is known to be a visualization column
			if (vizIndices && vizIndices.has(index)) {
				return;
			}

			let unitAttr = cell.getAttribute('units') || '';
			if (unitAttr.startsWith('!')) {
				unitAttr = unitAttr.substring(1);
			}
			units.push(unitAttr);

			let value = '';
			const hintboxContents = (cell.getAttribute('data-hintbox-html') ?? cell.getAttribute('data-hintbox-contents'));

			if (hintboxContents) {
				const match = hintboxContents.match(/>([^<]+)</);
				if (match && match[1]) {
					value = match[1].trim();
				}
			}

			if (!value) {
				value = cell.textContent.trim();
			}

			data.push(value);
		});

		return { data, units };
	}

	collectUnitsPerColumn(displayRows, vizIndices) {
		const columnUnits = [];

		displayRows.forEach(row => {
			const { units } = this.extractRowData(row, vizIndices);

			units.forEach((unit, colIndex) => {
				if (!columnUnits[colIndex]) {
					columnUnits[colIndex] = new Set();
				}

				if (unit && unit !== '') {
					columnUnits[colIndex].add(unit);
				}
			});
		});

		return columnUnits.map(unitSet => {
			if (!unitSet || unitSet.size === 0) {
				return '';
			}

			if (unitSet.size === 1) {
				return Array.from(unitSet)[0];
			}

			return Array.from(unitSet).join(',');
		});
	}

	addUnitsToHeaders(headers, columnUnits) {
		return headers.map((header, index) => {
			const unit = columnUnits[index];
			if (unit && unit !== '') {
				return `${header} (${unit})`;
			}
			return header;
		});
	}

	downloadCSV(csvContent, filename) {
		const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
		const link = document.createElement('a');

		if (navigator.msSaveBlob) { // IE 10+
			navigator.msSaveBlob(blob, filename);
		}
		else {
			link.href = URL.createObjectURL(blob);
			link.download = filename;
			link.style.display = 'none';
			document.body.appendChild(link);
			link.click();
			document.body.removeChild(link);
		}
	}

	arrayToCSV(data) {
		return data.map(row => {
			return row.map(cell => {
				const cellStr = String(cell);
				if (cellStr.includes(',') || cellStr.includes('"') || cellStr.includes('\n')) {
					return `"${cellStr.replace(/"/g, '""')}"`;
				}
				return cellStr;
			}).join(',');
		}).join('\n');
	}

}
