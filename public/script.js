document.addEventListener("DOMContentLoaded", function () {

    const $ = id => document.getElementById(id);

    let allMembers = [];
    let allMemberships = [];
    let selectedMembership = null;

    function escapeHTML(value) {
        return String(value ?? "").replace(/[&<>"']/g, char => ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#039;"
        })[char]);
    }

    function today() {
        const date = new Date();
        const localDate = new Date(
            date.getTime() - date.getTimezoneOffset() * 60000
        );
        return localDate.toISOString().slice(0, 10);
    }

    function formatDate(value) {
        if (!value) return "Not available";

        const date = new Date(String(value).slice(0, 10) + "T00:00:00");

        return Number.isNaN(date.getTime())
            ? "Not available"
            : date.toLocaleDateString("en-IN");
    }

    // =====================================
    // PHOTO URL
    // =====================================

    function getPhotoHTML(photo, className = "member-photo") {
        if (!photo) {
            return `<div class="no-photo">NO PHOTO</div>`;
        }

        const photoPath = String(photo).trim();

        if (!photoPath) {
            return `<div class="no-photo">NO PHOTO</div>`;
        }

        return `
            <img
                class="${className}"
                src="${escapeHTML(photoPath)}"
                alt="Member photo"
                loading="lazy"
                onerror="this.style.display='none';this.nextElementSibling.style.display='flex';"
            >
            <div class="no-photo" style="display:none;">PHOTO NOT FOUND</div>
        `;
    }

    async function api(url, options = {}) {
        const response = await fetch(url, {
            credentials: "same-origin",
            ...options
        });

        let result;

        try {
            result = await response.json();
        } catch (error) {
            throw new Error("Invalid server response.");
        }

        if (response.status === 401 && url !== "/api/auth/login") {
            window.location.href = "/login";
            throw new Error("Session expired. Please log in again.");
        }

        if (!response.ok) {
            throw new Error(result.message || "Request failed.");
        }

        return result;
    }

    function message(id, text) {
        if ($(id)) {
            $(id).textContent = text;
        }
    }

    // =====================================
    // 1. LOGIN
    // =====================================

    if ($("loginForm")) {
        $("loginForm").addEventListener("submit", async function (e) {
            e.preventDefault();

            try {
                const result = await api("/api/auth/login", {
                    method: "POST",
                    headers: {
                        "Content-Type": "application/json"
                    },
                    body: JSON.stringify({
                        username: $("username").value.trim(),
                        password: $("password").value
                    })
                });

                if (result.success) {
                    location.href = "/dashboard";
                } else {
                    message(
                        "message",
                        result.message || "Invalid login details."
                    );
                }

            } catch (error) {
                message("message", error.message);
            }
        });
    }

    // =====================================
    // 2. LOGOUT
    // =====================================

    if ($("logoutBtn")) {
        $("logoutBtn").addEventListener("click", async function () {
            try {
                const result = await api("/api/auth/logout", {
                    method: "POST"
                });

                if (result.success) {
                    location.href = "/login";
                } else {
                    alert(result.message || "Logout failed.");
                }

            } catch (error) {
                alert(error.message);
            }
        });
    }

    // =====================================
    // 3. TABS
    // =====================================

    document.querySelectorAll(".management-tab").forEach(button => {
        button.addEventListener("click", function () {

            document.querySelectorAll(".management-tab").forEach(tab => {
                tab.classList.remove("active");
            });

            document.querySelectorAll(".management-panel").forEach(panel => {
                panel.hidden = true;
                panel.classList.remove("active");
            });

            this.classList.add("active");

            const panel = $(this.dataset.tab);

            if (panel) {
                panel.hidden = false;
                panel.classList.add("active");
            }

            if (this.dataset.tab === "membersPanel") {
                loadMembers();
            }

            if (this.dataset.tab === "membershipsPanel") {
                loadMemberships();
            }
        });
    });

    // =====================================
    // 4. MEMBER PHOTO PREVIEW
    // =====================================

    function previewMemberPhoto(input) {
        if (!input || !input.files || !input.files[0]) return;

        const file = input.files[0];

        if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
            alert("Please select a JPG, PNG or WEBP image.");
            input.value = "";
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            alert("Photo must be smaller than 5 MB.");
            input.value = "";
            return;
        }

        const preview = $("photoPreview");

        if (preview) {
            if (preview.dataset.objectUrl) {
                URL.revokeObjectURL(preview.dataset.objectUrl);
            }

            const objectUrl = URL.createObjectURL(file);

            preview.dataset.objectUrl = objectUrl;
            preview.src = objectUrl;
            preview.style.display = "block";
        }

        if ($("cameraIcon")) {
            $("cameraIcon").style.display = "none";
        }

        if ($("photoText")) {
            $("photoText").style.display = "none";
        }
    }

    if ($("memberPhoto")) {
        $("memberPhoto").addEventListener("change", function () {
            previewMemberPhoto(this);
        });
    }

    // Support a separate gallery input if it is added to the HTML.
    if ($("memberGallery")) {
        $("memberGallery").addEventListener("change", function () {
            previewMemberPhoto(this);
        });
    }

    // =====================================
    // 5. LOAD MEMBERSHIP PLANS
    // =====================================

    async function loadPlans() {
        if (!$("plan_id")) return;

        try {
            const result = await api("/api/memberships/plans");
            const plans = result.plans || [];

            $("plan_id").innerHTML =
                '<option value="">Choose Custom Membership</option>' +
                plans.map(plan => `
                    <option
                        value="${Number(plan.id)}"
                        data-duration="${Number(plan.duration_days)}"
                        data-price="${Number(plan.price)}"
                    >
                        ${escapeHTML(plan.plan_name)} -
                        ${Number(plan.duration_days)} Days
                    </option>
                `).join("");

        } catch (error) {
            console.error("Plan loading:", error);
        }
    }

    // =====================================
    // 6. PLAN SELECTION
    // =====================================

    if ($("plan_id")) {
        $("plan_id").addEventListener("change", function () {
            const selected = this.options[this.selectedIndex];
            const planSelected = Boolean(this.value);

            $("customPlanFields").hidden = planSelected;

            $("plan_name").required = !planSelected;
            $("duration_days").required = !planSelected;

            if (planSelected) {
                const duration = selected.dataset.duration;
                const price = selected.dataset.price;

                $("plan_name").value =
                    selected.textContent.split(" - ")[0].trim();

                $("duration_days").value = duration;

                if (price !== undefined && price !== "") {
                    $("total_fee").value = price;
                }

            } else {
                $("plan_name").value = "";
                $("duration_days").value = "";
            }

            updateFeeSummary();
        });
    }

    // =====================================
    // 7. PAYMENT METHOD AND FEE SUMMARY
    // =====================================

    function updateInitialPaymentFields() {
        if (!$("first_payment")) return;

        const amount = Number($("first_payment").value || 0);
        const hasPayment = amount > 0;

        if ($("firstPaymentFields")) {
            $("firstPaymentFields").hidden = !hasPayment;
        }

        if (
            $("payment_method") &&
            $("payment_method").value === "PhonePe" &&
            hasPayment
        ) {
            $("transactionIdGroup").hidden = false;
            $("transaction_id").required = true;

        } else {
            if ($("transactionIdGroup")) {
                $("transactionIdGroup").hidden = true;
            }

            if ($("transaction_id")) {
                $("transaction_id").required = false;
                $("transaction_id").value = "";
            }
        }

        if ($("payment_date")) {
            $("payment_date").required = hasPayment;
        }

        if ($("payment_method")) {
            $("payment_method").required = hasPayment;
        }
    }

    function updateFeeSummary() {
        if (!$("total_fee")) return;

        const fee = Number($("total_fee").value || 0);
        const paid = Number($("first_payment")?.value || 0);
        const balance = Math.max(fee - paid, 0);

        if ($("summaryFee")) {
            $("summaryFee").textContent = "₹" + fee.toFixed(2);
        }

        if ($("summaryPaid")) {
            $("summaryPaid").textContent = "₹" + paid.toFixed(2);
        }

        if ($("summaryBalance")) {
            $("summaryBalance").textContent = "₹" + balance.toFixed(2);
        }

        updateInitialPaymentFields();
    }

    ["total_fee", "first_payment"].forEach(id => {
        if ($(id)) {
            $(id).addEventListener("input", updateFeeSummary);
        }
    });

    if ($("payment_method")) {
        $("payment_method").addEventListener(
            "change",
            updateInitialPaymentFields
        );
    }

    // =====================================
    // 8. COMPLETE MEMBER REGISTRATION
    // =====================================

    if ($("completeRegistrationForm")) {
        $("completeRegistrationForm").addEventListener(
            "submit",
            async function (e) {
                e.preventDefault();

                const fee = Number($("total_fee").value);
                const payment = Number($("first_payment").value || 0);
                const planId = $("plan_id").value;

                if (!Number.isFinite(fee) || fee < 0) {
                    message(
                        "registrationMessage",
                        "Enter a valid membership fee."
                    );
                    return;
                }

                if (
                    !Number.isFinite(payment) ||
                    payment < 0 ||
                    payment > fee
                ) {
                    message(
                        "registrationMessage",
                        "First payment must be between ₹0 and the total membership fee."
                    );
                    return;
                }

                if (!planId) {
                    if (
                        !$("plan_name").value.trim() ||
                        !Number.isInteger(Number($("duration_days").value)) ||
                        Number($("duration_days").value) < 1
                    ) {
                        message(
                            "registrationMessage",
                            "Enter a custom plan name and valid duration."
                        );
                        return;
                    }
                }

                if (payment > 0) {
                    if (
                        $("payment_method").value === "PhonePe" &&
                        !$("transaction_id").value.trim()
                    ) {
                        message(
                            "registrationMessage",
                            "Enter the PhonePe transaction ID."
                        );
                        return;
                    }

                    if (!$("payment_date").value) {
                        message(
                            "registrationMessage",
                            "Enter payment date."
                        );
                        return;
                    }
                }

                const formData = new FormData(this);

                formData.set("plan_id", planId);
                formData.set("first_payment", String(payment));

                // If camera and gallery use separate file inputs,
                // append the selected photo to the form.
                const photoInput = $("memberPhoto");
                const galleryInput = $("memberGallery");

                if (
                    galleryInput &&
                    galleryInput.files &&
                    galleryInput.files[0]
                ) {
                    formData.set("photo", galleryInput.files[0]);

                } else if (
                    photoInput &&
                    photoInput.files &&
                    photoInput.files[0]
                ) {
                    formData.set("photo", photoInput.files[0]);
                }

                $("registerButton").disabled = true;
                $("registerButton").textContent = "SAVING...";

                message(
                    "registrationMessage",
                    "Registering member and membership..."
                );

                try {
                    const result = await api(
                        "/api/members/register-complete",
                        {
                            method: "POST",
                            body: formData
                        }
                    );

                    if (result.success) {
                        message(
                            "registrationMessage",
                            `Success! Member registered. Expiry: ${formatDate(result.end_date)}. Remaining balance: ₹${Number(result.remaining_balance).toFixed(2)}`
                        );

                        this.reset();

                        if ($("photoPreview")) {
                            $("photoPreview").src = "";
                            $("photoPreview").style.display = "none";
                        }

                        if ($("cameraIcon")) {
                            $("cameraIcon").style.display = "block";
                        }

                        if ($("photoText")) {
                            $("photoText").style.display = "block";
                        }

                        $("customPlanFields").hidden = false;
                        $("plan_name").required = true;
                        $("duration_days").required = true;

                        if ($("join_date")) {
                            $("join_date").value = today();
                        }

                        if ($("start_date")) {
                            $("start_date").value = today();
                        }

                        if ($("payment_date")) {
                            $("payment_date").value = today();
                        }

                        updateFeeSummary();

                        await loadMembers();
                        await loadMemberships();

                    } else {
                        message(
                            "registrationMessage",
                            result.message || "Registration failed."
                        );
                    }

                } catch (error) {
                    message("registrationMessage", error.message);

                } finally {
                    $("registerButton").disabled = false;
                    $("registerButton").textContent =
                        "ADD MEMBER & CREATE MEMBERSHIP";
                }
            }
        );
    }

    // =====================================
    // 9. LOAD MEMBERS
    // =====================================

    async function loadMembers() {
        if (!$("membersList")) return;

        $("membersList").innerHTML = "<p>Loading members...</p>";

        try {
            const result = await api("/api/members/all");

            allMembers = result.members || [];

            displayMembers(allMembers);

        } catch (error) {
            $("membersList").innerHTML =
                `<p>${escapeHTML(error.message)}</p>`;
        }
    }

    // =====================================
    // 10. DISPLAY MEMBERS
    // =====================================

    function displayMembers(members) {
        if (!$("membersList")) return;

        if (!members.length) {
            $("membersList").innerHTML = "<p>No members found.</p>";
            return;
        }

        $("membersList").innerHTML = members.map(member => `
            <div class="management-card">

                <div class="member-avatar">
                    ${getPhotoHTML(member.photo)}
                </div>

                <h3>${escapeHTML(member.full_name)}</h3>

                <div class="member-info-grid">

                    <div class="member-info-item">
                        <span>PHONE</span>
                        <p>${escapeHTML(member.phone)}</p>
                    </div>

                    <div class="member-info-item">
                        <span>EMAIL</span>
                        <p>${escapeHTML(member.email || "Not provided")}</p>
                    </div>

                    <div class="member-info-item">
                        <span>GENDER</span>
                        <p>${escapeHTML(member.gender || "Not provided")}</p>
                    </div>

                    <div class="member-info-item">
                        <span>JOINING DATE</span>
                        <p>${formatDate(member.join_date)}</p>
                    </div>

                </div>

                <div class="member-actions">

                    <button
                        class="edit-btn"
                        data-id="${Number(member.id)}"
                    >
                        EDIT
                    </button>

                    <button
                        class="delete-btn"
                        data-id="${Number(member.id)}"
                    >
                        DEACTIVATE
                    </button>

                </div>

            </div>
        `).join("");
    }

    // =====================================
    // 11. MEMBER SEARCH
    // =====================================

    if ($("searchMember")) {
        $("searchMember").addEventListener("input", function () {
            const value = this.value.toLowerCase().trim();

            displayMembers(
                allMembers.filter(member =>
                    String(member.full_name || "")
                        .toLowerCase().includes(value) ||
                    String(member.phone || "")
                        .toLowerCase().includes(value)
                )
            );
        });
    }

    // =====================================
    // 12. EDIT AND DEACTIVATE MEMBERS
    // =====================================

    if ($("membersList")) {
        $("membersList").addEventListener("click", async function (e) {

            const editButton = e.target.closest(".edit-btn");
            const deleteButton = e.target.closest(".delete-btn");

            if (editButton) {
                const id = Number(editButton.dataset.id);

                const member = allMembers.find(
                    item => Number(item.id) === id
                );

                if (!member) return;

                const name = prompt("Member name:", member.full_name);
                if (name === null) return;

                const phone = prompt("Phone:", member.phone);
                if (phone === null) return;

                const email = prompt("Email:", member.email || "");
                if (email === null) return;

                const gender = prompt("Gender:", member.gender || "");
                if (gender === null) return;

                const date = prompt(
                    "Joining date (YYYY-MM-DD):",
                    String(member.join_date || "").slice(0, 10)
                );

                if (date === null) return;

                if (!name.trim() || !phone.trim() || !date.trim()) {
                    alert("Name, phone and joining date are required.");
                    return;
                }

                const data = new FormData();

                data.append("full_name", name.trim());
                data.append("phone", phone.trim());
                data.append("email", email.trim());
                data.append("gender", gender.trim());
                data.append("join_date", date.trim());

                try {
                    const result = await api(`/api/members/${id}`, {
                        method: "PUT",
                        body: data
                    });

                    alert(result.message || "Member updated.");

                    await loadMembers();
                    await loadMemberships();

                } catch (error) {
                    alert(error.message);
                }
            }

            if (deleteButton) {
                const id = Number(deleteButton.dataset.id);

                if (!confirm("Deactivate this member?")) return;

                try {
                    const result = await api(`/api/members/${id}`, {
                        method: "DELETE"
                    });

                    alert(result.message || "Member deactivated.");

                    await loadMembers();
                    await loadMemberships();

                } catch (error) {
                    alert(error.message);
                }
            }
        });
    }

    // =====================================
    // 13. LOAD MEMBERSHIPS
    // =====================================

    async function loadMemberships() {
        if (!$("activeMemberships")) return;

        $("activeMemberships").innerHTML =
            '<p class="expiry-empty">Loading memberships...</p>';

        $("expiringMemberships").innerHTML =
            '<p class="expiry-empty">Loading memberships...</p>';

        $("expiredMemberships").innerHTML =
            '<p class="expiry-empty">Loading memberships...</p>';

        try {
            const result = await api("/api/memberships/all");

            allMemberships = result.memberships || [];

            displayMemberships(allMemberships);

        } catch (error) {
            const errorHTML =
                `<p class="expiry-empty">${escapeHTML(error.message)}</p>`;

            $("activeMemberships").innerHTML = errorHTML;
            $("expiringMemberships").innerHTML = errorHTML;
            $("expiredMemberships").innerHTML = errorHTML;
        }
    }

    // =====================================
    // 14. MEMBERSHIP CARD WITH PHOTO
    // =====================================

    function membershipCard(item, category) {
        const fee = Number(item.total_fee || 0);
        const paid = Number(item.total_paid || 0);
        const balance = Number(item.remaining_balance || 0);
        const days = Number(item.days_remaining);

        let statusText = "ACTIVE";
        let statusClass = "active";

        if (category === "expiring") {
            statusText = days === 0
                ? "EXPIRES TODAY"
                : `EXPIRES IN ${days} DAY${days === 1 ? "" : "S"}`;

            statusClass = "soon";

        } else if (category === "expired") {
            statusText = "EXPIRED";
            statusClass = "expired";
        }

        return `
            <div class="expiry-member-card">

                <div class="expiry-member-photo">
                    ${getPhotoHTML(item.photo)}
                </div>

                <h4>${escapeHTML(item.full_name)}</h4>

                <p>
                    <strong>Phone:</strong>
                    ${escapeHTML(item.phone)}
                </p>

                <p>
                    <strong>Plan:</strong>
                    ${escapeHTML(item.plan_name)}
                </p>

                <p>
                    <strong>Start:</strong>
                    ${formatDate(item.start_date)}
                </p>

                <p>
                    <strong>Expiry:</strong>
                    ${formatDate(item.end_date)}
                </p>

                <p>
                    <strong>Total Fee:</strong>
                    ₹${fee.toFixed(2)}
                </p>

                <p>
                    <strong>Paid:</strong>
                    ₹${paid.toFixed(2)}
                </p>

                <p>
                    <strong>Balance:</strong>
                    ₹${balance.toFixed(2)}
                </p>

                <span class="expiry-status ${statusClass}">
                    ${escapeHTML(statusText)}
                </span>

                <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px;">

                    <button
                        type="button"
                        class="history-btn"
                        data-id="${Number(item.id)}"
                    >
                        PAYMENT HISTORY
                    </button>

                    ${
                        balance > 0
                        ? `<button
                               type="button"
                               class="record-payment-btn"
                               data-id="${Number(item.id)}"
                           >
                               RECORD PAYMENT
                           </button>`
                        : ""
                    }

                </div>

            </div>
        `;
    }

    // =====================================
    // 15. DISPLAY THREE EXPIRY COLUMNS
    // =====================================

    function displayMemberships(memberships) {
        if (!$("activeMemberships")) return;

        const searchValue =
            ($("searchMembership")?.value || "").toLowerCase().trim();

        const filtered = memberships.filter(item =>
            String(item.full_name || "")
                .toLowerCase().includes(searchValue) ||
            String(item.phone || "")
                .toLowerCase().includes(searchValue)
        );

        const active = filtered.filter(item =>
            item.expiry_status === "Active"
        );

        const expiring = filtered.filter(item =>
            item.expiry_status === "Expiring Soon"
        );

        const expired = filtered.filter(item =>
            item.expiry_status === "Expired"
        );

        $("activeCount").textContent = active.length;
        $("expiringCount").textContent = expiring.length;
        $("expiredCount").textContent = expired.length;

        $("activeMemberships").innerHTML = active.length
            ? active.map(item => membershipCard(item, "active")).join("")
            : '<p class="expiry-empty">No active memberships.</p>';

        $("expiringMemberships").innerHTML = expiring.length
            ? expiring.map(item => membershipCard(item, "expiring")).join("")
            : '<p class="expiry-empty">No memberships expiring within 3 days.</p>';

        $("expiredMemberships").innerHTML = expired.length
            ? expired.map(item => membershipCard(item, "expired")).join("")
            : '<p class="expiry-empty">No expired memberships.</p>';
    }

    // =====================================
    // 16. MEMBERSHIP SEARCH
    // =====================================

    if ($("searchMembership")) {
        $("searchMembership").addEventListener("input", function () {
            displayMemberships(allMemberships);
        });
    }

    // =====================================
    // 17. OPEN FUTURE PAYMENT FORM
    // =====================================

    document.addEventListener("click", function (e) {
        const button = e.target.closest(".record-payment-btn");

        if (!button) return;

        const id = Number(button.dataset.id);

        selectedMembership = allMemberships.find(
            item => Number(item.id) === id
        );

        if (!selectedMembership) return;

        const balance = Number(
            selectedMembership.remaining_balance || 0
        );

        $("paymentMemberName").textContent =
            "Member: " + selectedMembership.full_name;

        $("paymentBalance").textContent =
            "Remaining Balance: ₹" + balance.toFixed(2);

        $("futurePaymentForm").reset();

        $("future_payment_date").value = today();

        $("futureTransactionGroup").hidden = true;
        $("future_transaction_id").required = false;

        $("paymentSection").hidden = false;

        $("paymentSection").scrollIntoView({
            behavior: "smooth"
        });
    });

    // =====================================
    // 18. FUTURE PAYMENT METHOD
    // =====================================

    if ($("future_payment_method")) {
        $("future_payment_method").addEventListener("change", function () {
            const phonePe = this.value === "PhonePe";

            $("futureTransactionGroup").hidden = !phonePe;
            $("future_transaction_id").required = phonePe;

            if (!phonePe) {
                $("future_transaction_id").value = "";
            }
        });
    }

    // =====================================
    // 19. SAVE FUTURE PAYMENT
    // =====================================

    if ($("futurePaymentForm")) {
        $("futurePaymentForm").addEventListener("submit", async function (e) {
            e.preventDefault();

            if (!selectedMembership) return;

            const amount = Number($("future_payment_amount").value);
            const method = $("future_payment_method").value;
            const transaction =
                $("future_transaction_id").value.trim();

            const balance = Number(
                selectedMembership.remaining_balance || 0
            );

            if (
                !Number.isFinite(amount) ||
                amount <= 0 ||
                amount > balance
            ) {
                message(
                    "futurePaymentMessage",
                    `Enter an amount up to ₹${balance.toFixed(2)}.`
                );
                return;
            }

            if (method === "PhonePe" && !transaction) {
                message(
                    "futurePaymentMessage",
                    "Enter PhonePe transaction ID."
                );
                return;
            }

            try {
                const result = await api(
                    `/api/memberships/${Number(selectedMembership.id)}/payments`,
                    {
                        method: "POST",
                        headers: {
                            "Content-Type": "application/json"
                        },
                        body: JSON.stringify({
                            amount,
                            payment_method: method,
                            transaction_id: transaction,
                            payment_date: $("future_payment_date").value
                        })
                    }
                );

                message(
                    "futurePaymentMessage",
                    result.message || "Payment recorded successfully."
                );

                $("paymentSection").hidden = true;
                selectedMembership = null;

                await loadMemberships();

            } catch (error) {
                message("futurePaymentMessage", error.message);
            }
        });
    }

    if ($("closePayment")) {
        $("closePayment").addEventListener("click", function () {
            $("paymentSection").hidden = true;
            selectedMembership = null;
        });
    }

    // =====================================
    // 20. PAYMENT HISTORY
    // =====================================

    document.addEventListener("click", async function (e) {
        const button = e.target.closest(".history-btn");

        if (!button) return;

        const id = Number(button.dataset.id);

        $("historySection").hidden = false;

        $("paymentHistory").innerHTML =
            "<p>Loading payment history...</p>";

        $("historySection").scrollIntoView({
            behavior: "smooth"
        });

        try {
            const result = await api(`/api/memberships/${id}/payments`);
            const payments = result.payments || [];

            if (!payments.length) {
                $("paymentHistory").innerHTML =
                    "<p>No payments recorded yet.</p>";
                return;
            }

            $("paymentHistory").innerHTML = payments.map(payment => `
                <div class="payment-history-item">

                    <p>
                        <strong>Amount:</strong>
                        ₹${Number(payment.amount).toFixed(2)}
                    </p>

                    <p>
                        <strong>Method:</strong>
                        ${escapeHTML(payment.payment_method)}
                    </p>

                    <p>
                        <strong>Date:</strong>
                        ${formatDate(payment.payment_date)}
                    </p>

                    <p>
                        <strong>Details:</strong>
                        ${escapeHTML(payment.notes || "None")}
                    </p>

                </div>
            `).join("");

        } catch (error) {
            $("paymentHistory").innerHTML =
                `<p>${escapeHTML(error.message)}</p>`;
        }
    });

    if ($("closeHistory")) {
        $("closeHistory").addEventListener("click", function () {
            $("historySection").hidden = true;
        });
    }

    // =====================================
    // 21. INITIAL SETUP
    // =====================================

    if ($("join_date")) {
        $("join_date").value = today();
    }

    if ($("start_date")) {
        $("start_date").value = today();
    }

    if ($("payment_date")) {
        $("payment_date").value = today();
    }

    if ($("future_payment_date")) {
        $("future_payment_date").value = today();
    }

    if ($("plan_id")) {
        loadPlans();
    }

    if ($("membersList")) {
        loadMembers();
    }

    if ($("activeMemberships")) {
        loadMemberships();
    }

    if ($("customPlanFields")) {
        $("customPlanFields").hidden = false;
    }

    if ($("plan_name")) {
        $("plan_name").required = true;
    }

    if ($("duration_days")) {
        $("duration_days").required = true;
    }

    if ($("total_fee")) {
        updateFeeSummary();
    }

});
