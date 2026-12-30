#include "cloud.h"
#include "book.h"
#include "config.h"
#include <cctype>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <curl/curl.h>
#include <map>
#include <vector>
#ifdef __3DS__
#include <3ds.h>
static unsigned long long seconds() { return svcGetSystemTick() / SYSCLOCK_ARM11; }
#else
#include <ctime>
static unsigned long long seconds() { return time(nullptr); }
#endif

#ifndef GOOGLE_CLIENT_SECRET
#define GOOGLE_CLIENT_SECRET ""
#endif

static const std::string DB = "projects/" FIREBASE_PROJECT "/databases/(default)/documents";
static const char* const CONTENT[] = {"name", "baseAmount", "creationType", "inspiredName", "isAccord", "composition",
    "pyramid", "concentration", "bottleCost", "gender", "description"};

// ---------- Firestore's JSON <-> ordinary JSON ----------
static json_t* toFire(json_t* v) {
    switch (json_typeof(v)) {
        case JSON_STRING: return json_pack("{s:O}", "stringValue", v);
        case JSON_TRUE: case JSON_FALSE: return json_pack("{s:O}", "booleanValue", v);
        case JSON_INTEGER: return json_pack("{s:o}", "integerValue", json_sprintf("%lld", (long long)json_integer_value(v)));
        case JSON_REAL: {
            double d = json_real_value(v);
            if (d == std::floor(d) && std::fabs(d) < 1e15)      // the website stores whole numbers this way
                return json_pack("{s:o}", "integerValue", json_sprintf("%.0f", d));
            return json_pack("{s:O}", "doubleValue", v);
        }
        case JSON_ARRAY: {
            json_t* a = json_array(); size_t i; json_t* x;
            json_array_foreach(v, i, x) json_array_append_new(a, toFire(x));
            return json_pack("{s:{s:o}}", "arrayValue", "values", a);
        }
        case JSON_OBJECT: {
            json_t* m = json_object(); const char* k; json_t* x;
            json_object_foreach(v, k, x) json_object_set_new(m, k, toFire(x));
            return json_pack("{s:{s:o}}", "mapValue", "fields", m);
        }
        default: return json_pack("{s:n}", "nullValue");
    }
}

static json_t* fromFields(json_t* fields);

static json_t* fromFire(json_t* v) {
    json_t* x;
    if ((x = json_object_get(v, "integerValue"))) return json_integer(atoll(json_is_string(x) ? json_string_value(x) : "0"));
    if ((x = json_object_get(v, "arrayValue"))) {
        json_t* a = json_array(); size_t i; json_t* e;
        json_array_foreach(json_object_get(x, "values"), i, e) json_array_append_new(a, fromFire(e));
        return a;
    }
    if ((x = json_object_get(v, "mapValue"))) return fromFields(json_object_get(x, "fields"));
    for (const char* k : {"stringValue", "booleanValue", "doubleValue", "timestampValue"})
        if ((x = json_object_get(v, k))) return json_incref(x);
    return json_null();
}

static json_t* fromFields(json_t* fields) {
    json_t* o = json_object(); const char* k; json_t* v;
    json_object_foreach(fields, k, v) json_object_set_new(o, k, fromFire(v));
    return o;
}

// ---------- the same rules the website uses ----------
static std::string genderOf(json_t* d) {
    std::string raw;
    for (const char* k : {"gender", "targetGender", "audience", "forGender", "sex", "gender_target"})
        if (raw.empty()) raw = Book::text(d, k);
    for (char& c : raw) c = tolower(c);
    auto has = [&](const char* s) { return raw.find(s) != std::string::npos; };
    if (raw.empty()) return "";
    if (has("unisex") || has("neutral") || has("everyone") || has("both") || raw == "all") return "unisex";
    if (has("women") || has("woman") || has("female") || has("feminine") || has("ladies") || raw == "her" || raw == "f") return "women";
    if (has("men") || has("man") || has("male") || has("masculine") || raw == "him" || raw == "m") return "men";
    return "";
}

static json_t* snapshotOf(json_t* d) {
    std::string kind = Book::text(d, "creationType");
    json_t* pyramid = json_object_get(d, "pyramid");
    json_t* s = json_object();
    Book::setText(s, "name", Book::text(d, "name"));
    json_object_set_new(s, "baseAmount", json_real(Book::number(d, "baseAmount")));
    Book::setText(s, "creationType", kind.empty() ? "Original" : kind);
    Book::setText(s, "inspiredName", Book::text(d, "inspiredName"));
    Book::setFlag(s, "isAccord", Book::flag(d, "isAccord"));
    json_t* comp = json_object_get(d, "composition");
    json_object_set_new(s, "composition", json_is_array(comp) ? json_deep_copy(comp) : json_array());
    json_object_set_new(s, "pyramid", json_is_object(pyramid) ? json_deep_copy(pyramid) : json_null());
    Book::setText(s, "concentration", Book::text(d, "concentration"));
    json_object_set_new(s, "bottleCost", json_real(Book::number(d, "bottleCost")));
    Book::setText(s, "gender", genderOf(d));
    Book::setText(s, "description", Book::text(d, "description"));
    size_t i; json_t* c;
    json_array_foreach(json_object_get(s, "composition"), i, c)     // 2 and 2.0 must compare equal
        if (json_is_object(c)) json_object_set_new(c, "ml", json_real(Book::number(c, "ml")));
    return s;
}

static json_t* withPublishing(json_t* snapshot, json_t* d) {        // takes over snapshot
    Book::setFlag(snapshot, "public", Book::flag(d, "public"));
    Book::setText(snapshot, "publicVisibility", Book::text(d, "publicVisibility") == "notes" ? "notes" : "full");
    return snapshot;
}

static std::string lower(std::string s) {
    size_t a = s.find_first_not_of(" \t"), b = s.find_last_not_of(" \t");
    s = a == std::string::npos ? "" : s.substr(a, b - a + 1);
    for (char& c : s) c = tolower(c);
    return s;
}

static std::string diffSummary(json_t* prev, json_t* next) {
    typedef std::map<std::string, std::pair<std::string, double>> Items;
    auto toMap = [](json_t* d, bool fixOnly) {
        Items m; size_t i; json_t* c;
        json_array_foreach(json_object_get(d, "composition"), i, c)
            if (!fixOnly || Book::flag(c, "fixative")) m[lower(Book::text(c, "name"))] = {Book::text(c, "name"), Book::number(c, "ml")};
        return m;
    };
    Items a = toMap(prev, false), b = toMap(next, false), fa = toMap(prev, true), fb = toMap(next, true);
    std::string added, removed, amounts, out;
    auto list = [](std::string& s, const std::string& n) { s += (s.empty() ? "" : ", ") + n; };
    auto part = [&](const std::string& s) { out += (out.empty() ? "" : " \u00b7 ") + s; };
    for (auto& x : b) {
        auto was = a.find(x.first);
        if (was == a.end()) list(added, x.second.first);
        else if (std::fabs(was->second.second - x.second.second) > 1e-9) list(amounts, x.second.first);
    }
    for (auto& x : a) if (!b.count(x.first)) list(removed, x.second.first);
    bool fix = fa.size() != fb.size();
    for (auto& x : fa) fix |= !fb.count(x.first);
    auto differs = [&](const char* k) { return !json_equal(json_object_get(prev, k), json_object_get(next, k)); };
    if (!added.empty()) part("Added " + added);
    if (!removed.empty()) part("Removed " + removed);
    if (!amounts.empty()) part("Changed amount of " + amounts);
    if (differs("pyramid")) part("Edited notes pyramid");
    if (fix) part("Changed fixative marks");
    if (differs("gender")) part("Changed intended-for");
    if (differs("name")) part("Renamed");
    if (differs("description")) part("Edited write-up");
    if (differs("baseAmount") || differs("concentration") || differs("bottleCost") || differs("creationType") || differs("inspiredName")) part("Edited details");
    if (out.empty()) out = "No changes";
    if (out.size() > 220) {
        size_t n = 220;
        while (n && ((unsigned char)out[n] & 0xC0) == 0x80) n--;    // don't cut a letter in half
        out.resize(n);
    }
    return out;
}

// ---------- HTTP ----------
Cloud::~Cloud() { if (curl) curl_easy_cleanup((CURL*)curl); }

static size_t collect(char* p, size_t s, size_t n, void* out) { ((std::string*)out)->append(p, s * n); return s * n; }

static int keepGoing(void* self, curl_off_t, curl_off_t, curl_off_t, curl_off_t) { return ((Cloud*)self)->cancel; }

std::string Cloud::escape(const std::string& s) {
    static const char hex[] = "0123456789ABCDEF";
    std::string o;
    for (unsigned char c : s)
        if (isalnum(c) || strchr("-_.~", c)) o += c; else { o += '%'; o += hex[c >> 4]; o += hex[c & 15]; }
    return o;
}

void Cloud::request(Reply& r, const char* method, const std::string& url, const char* type, const std::string& data, bool auth) {
    json_decref(r.body);
    r = Reply();
    if (!curl) curl = curl_easy_init();
    CURL* c = (CURL*)curl;
    curl_easy_reset(c);                                 // keeps the connection open for the next call
    std::string out;
    curl_slist* h = nullptr;
    if (type) h = curl_slist_append(h, (std::string("Content-Type: ") + type).c_str());
    if (auth) h = curl_slist_append(h, ("Authorization: Bearer " + token).c_str());
    curl_easy_setopt(c, CURLOPT_URL, url.c_str());
    curl_easy_setopt(c, CURLOPT_CUSTOMREQUEST, method);
    if (type) {
        curl_easy_setopt(c, CURLOPT_POSTFIELDS, data.data());
        curl_easy_setopt(c, CURLOPT_POSTFIELDSIZE, (long)data.size());
    }
    curl_easy_setopt(c, CURLOPT_HTTPHEADER, h);
    curl_easy_setopt(c, CURLOPT_WRITEFUNCTION, collect);
    curl_easy_setopt(c, CURLOPT_WRITEDATA, &out);
    curl_easy_setopt(c, CURLOPT_USERAGENT, "FragranceMaker-3DS");
    curl_easy_setopt(c, CURLOPT_CONNECTTIMEOUT, 15L);
    curl_easy_setopt(c, CURLOPT_TIMEOUT, 40L);
    curl_easy_setopt(c, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(c, CURLOPT_NOPROGRESS, 0L);
    curl_easy_setopt(c, CURLOPT_XFERINFOFUNCTION, keepGoing);
    curl_easy_setopt(c, CURLOPT_XFERINFODATA, this);
#ifdef __3DS__
    curl_easy_setopt(c, CURLOPT_CAINFO, "romfs:/google-roots.pem");
#endif
    CURLcode rc = curl_easy_perform(c);
    curl_slist_free_all(h);
    if (rc == CURLE_OK) {
        curl_easy_getinfo(c, CURLINFO_RESPONSE_CODE, &r.status);
        r.body = json_loads(out.c_str(), JSON_DECODE_ANY, nullptr);
        json_t* e = json_is_array(r.body) ? json_object_get(json_array_get(r.body, 0), "error") : json_object_get(r.body, "error");
        if (json_is_string(e)) r.code = json_string_value(e);
        else if (e) { r.code = Book::text(e, "status"); if (r.code.empty() || r.code == "INVALID_ARGUMENT") r.code = Book::text(e, "message"); }
        error.clear();
    } else if (rc == CURLE_PEER_FAILED_VERIFICATION || rc == CURLE_SSL_CACERT_BADFILE)
        error = "Secure connection failed. Check the 3DS date & time.";
    else error = "Can't reach the internet. Changes are safe here.";
}

bool Cloud::fail(const Reply& r, const char* what) {
    if (!r.status) return false;                        // request() already explained it
    if (r.status == 401) token.clear();
    error = std::string(what) + (r.status == 403 ? ": not allowed" : "") + " (" + std::to_string(r.status) + (r.code.empty() ? "" : " " + r.code.substr(0, 40)) + ")";
    return false;
}

// ---------- signing in ----------
bool Cloud::configured() { return sizeof(GOOGLE_CLIENT_SECRET) > 1; }

void Cloud::loadSession() {
    json_t* s = json_load_file(sessionFile.c_str(), 0, nullptr);
    refresh = Book::text(s, "refreshToken");
    uid = Book::text(s, "uid");
    name = Book::text(s, "name");
    if (uid.empty()) refresh.clear();
    json_decref(s);
}

void Cloud::saveSession() {
    json_t* s = json_pack("{s:s, s:s, s:s}", "refreshToken", refresh.c_str(), "uid", uid.c_str(), "name", name.c_str());
    json_dump_file(s, sessionFile.c_str(), 0);
    json_decref(s);
}

void Cloud::signOut() {
    remove(sessionFile.c_str());
    refresh.clear(); token.clear(); uid.clear(); name.clear();
    expired = false;
}

static const char* const FORM = "application/x-www-form-urlencoded";

bool Cloud::startSignIn(DeviceCode& code) {
    Reply r;
    request(r, "POST", URL_GOOGLE "/device/code", FORM, "client_id=" + escape(GOOGLE_CLIENT_ID) + "&scope=" + escape("openid email profile"), false);
    code.device = Book::text(r.body, "device_code");
    code.user = Book::text(r.body, "user_code");
    code.url = Book::text(r.body, "verification_url");
    code.interval = (int)Book::number(r.body, "interval");
    if (code.interval < 1) code.interval = 5;
    code.expires = (int)Book::number(r.body, "expires_in");
    bool ok = r.status == 200 && !code.device.empty();
    if (!ok) fail(r, "Google didn't give a code");
    json_decref(r.body);
    return ok;
}

Cloud::Poll Cloud::pollSignIn(DeviceCode& code) {
    Reply r;
    request(r, "POST", URL_GOOGLE "/token", FORM, "client_id=" + escape(GOOGLE_CLIENT_ID) + "&client_secret=" + escape(GOOGLE_CLIENT_SECRET) +
        "&device_code=" + escape(code.device) + "&grant_type=" + escape("urn:ietf:params:oauth:grant-type:device_code"), false);
    std::string google = Book::text(r.body, "id_token");
    Poll result = FAILED;
    if (r.code == "authorization_pending" || !r.status) result = WAITING;       // a Wi-Fi hiccup is not a "no"
    else if (r.code == "slow_down") { code.interval += 5; result = WAITING; }
    else if (r.code == "access_denied") error = "Sign-in was cancelled.";
    else if (r.code == "expired_token") error = "That code ran out. Try again.";
    else if (google.empty()) fail(r, "Google sign-in failed");
    else {
        json_t* b = json_pack("{s:s, s:s, s:b, s:b}", "postBody", ("id_token=" + escape(google) + "&providerId=google.com").c_str(),
            "requestUri", "http://localhost", "returnSecureToken", 1, "returnIdpCredential", 0);
        char* data = json_dumps(b, 0);
        request(r, "POST", URL_IDENTITY "/v1/accounts:signInWithIdp?key=" FIREBASE_KEY, "application/json", data, false);
        free(data);
        json_decref(b);
        if (r.status == 200 && !Book::text(r.body, "refreshToken").empty()) {
            refresh = Book::text(r.body, "refreshToken");
            token = Book::text(r.body, "idToken");
            tokenUntil = seconds() + 3000;
            uid = Book::text(r.body, "localId");
            name = Book::text(r.body, "displayName");
            name = name.substr(0, name.find(' '));
            expired = false;
            // The name chosen on the website wins over the Google one.
            request(r, "GET", URL_FIRESTORE "/v1/" + DB + "/users/" + uid, nullptr, "", true);
            json_t* p = fromFields(json_object_get(r.body, "fields"));
            if (!Book::text(p, "displayName").empty()) name = Book::text(p, "displayName");
            json_decref(p);
            if (name.empty()) name = "Perfumer";
            saveSession();
            error.clear();
            result = DONE;
        } else fail(r, "Firebase sign-in failed");
    }
    json_decref(r.body);
    return result;
}

bool Cloud::freshToken() {
    if (!token.empty() && seconds() < tokenUntil) return true;
    Reply r;
    request(r, "POST", URL_TOKEN "/v1/token?key=" FIREBASE_KEY, FORM, "grant_type=refresh_token&refresh_token=" + escape(refresh), false);
    token = Book::text(r.body, "id_token");
    bool ok = r.status == 200 && !token.empty();
    if (ok) {
        tokenUntil = seconds() + 3000;                  // they last an hour
        std::string next = Book::text(r.body, "refresh_token");
        if (!next.empty() && next != refresh) { refresh = next; saveSession(); }
    } else if (r.status == 400) {
        expired = true;
        error = "Please sign in again.";
    } else fail(r, "Couldn't renew sign-in");
    json_decref(r.body);
    return ok;
}

// ---------- syncing ----------
bool Cloud::commit(json_t* writes, Reply& r) {
    json_t* b = json_pack("{s:o}", "writes", writes);
    char* data = json_dumps(b, JSON_REAL_PRECISION(10));
    request(r, "POST", URL_FIRESTORE "/v1/" + DB + ":commit", "application/json", data, true);
    free(data);
    json_decref(b);
    return r.status == 200;
}

static json_t* serverTime(std::initializer_list<const char*> fields) {
    json_t* a = json_array();
    for (const char* f : fields) json_array_append_new(a, json_pack("{s:s, s:s}", "fieldPath", f, "setToServerValue", "REQUEST_TIME"));
    return a;
}

static json_t* writeDoc(const std::string& path, json_t* data, json_t* transforms, json_t* condition) {     // takes over all three
    json_t* f = toFire(data);
    json_t* w = json_pack("{s:{s:s, s:O}, s:o, s:o}", "update", "name", (DB + "/" + path).c_str(),
        "fields", json_object_get(json_object_get(f, "mapValue"), "fields"), "updateTransforms", transforms, "currentDocument", condition);
    json_decref(f);
    json_decref(data);
    return w;
}

static json_t* revisionWrite(const std::string& id, int rev, json_t* snapshot, const std::string& summary, const std::string& uid, const std::string& name) {
    json_t* d = json_pack("{s:i, s:s, s:s, s:s, s:O}", "rev", rev, "savedBy", uid.c_str(), "savedByName", name.c_str(), "summary", summary.c_str(), "snapshot", snapshot);
    return writeDoc("formulas/" + id + "/revisions/" + Book::newId(), d, serverTime({"savedAt"}), json_pack("{s:b}", "exists", 0));
}

bool Cloud::upload(json_t* f, json_t* done) {
    Reply r;
    std::string id = Book::text(f, "_id");
    json_t* mine = snapshotOf(f);
    json_t* full = withPublishing(json_copy(mine), f);
    bool ok = false;
    int rev = 0;

    // A brand-new formula, or this 3DS's version of one that changed elsewhere
    auto create = [&](const std::string& newId, json_t* content) {
        json_t* d = json_copy(content);
        json_object_update_new(d, json_pack("{s:s, s:[], s:i, s:s}", "uid", uid.c_str(), "editors", "rev", 1, "lastEditedBy", uid.c_str()));
        bool made = commit(json_pack("[o]", writeDoc("formulas/" + newId, d, serverTime({"createdAt", "updatedAt"}), json_pack("{s:b}", "exists", 0))), r);
        if (r.status == 409) return true;               // it got there last time; only the answer was lost
        if (!made) return fail(r, "Upload failed");
        json_t* snap = snapshotOf(content);
        Reply h;                                        // like the website: missing history isn't fatal
        commit(json_pack("[o]", revisionWrite(newId, 1, snap, "Created", uid, name)), h);
        json_decref(h.body);
        json_decref(snap);
        return true;
    };

    // Copies get an ID made from their contents, so a retry can't make a second one
    // and a different version can't be mistaken for one that's already there.
    int base = Book::flag(f, "_new") ? 1 : (int)json_integer_value(json_object_get(f, "_rev"));
    char* contents = json_dumps(full, JSON_SORT_KEYS | JSON_COMPACT);
    unsigned long long hash = 14695981039346656037ull;
    for (char* c = contents; *c; c++) hash = (hash ^ (unsigned char)*c) * 1099511628211ull;
    free(contents);
    char tail[40];
    snprintf(tail, sizeof tail, "-3ds%d-%016llx", base, hash);
    const std::string copyId = id + tail;

    if (Book::flag(f, "_new")) {
        ok = create(id, full);
        rev = 1;
    }
    // Also when a "new" formula turns out to be there already: it may have been edited since.
    if (!Book::flag(f, "_new") || (ok && r.status == 409)) {
        ok = false;
        request(r, "GET", URL_FIRESTORE "/v1/" + DB + "/formulas/" + id, nullptr, "", true);
        if (r.status == 200) {
            json_t* cur = fromFields(json_object_get(r.body, "fields"));
            std::string when = Book::text(r.body, "updateTime");
            json_t* theirs = snapshotOf(cur);
            json_t* theirsFull = withPublishing(json_copy(theirs), cur);
            int curRev = (int)json_integer_value(json_object_get(cur, "rev"));
            if (json_equal(theirsFull, full)) { ok = true; rev = curRev; }      // nothing to send, or already sent
            else if (curRev != base) {
                json_t* copy = json_copy(full);
                Book::setText(copy, "name", Book::text(full, "name") + " (3DS copy)");
                Book::setFlag(copy, "public", false);
                ok = create(copyId, copy);
                json_decref(copy);
                json_decref(full);
                full = json_incref(theirsFull);
                rev = curRev;
                if (ok) conflicts++;
            } else {
                rev = curRev + 1;
                json_t* writes = json_array();
                if (!curRev) {                          // from before version tracking: keep the original as v1
                    json_array_append_new(writes, revisionWrite(id, 1, theirs, "Original (before version tracking)", uid, name));
                    rev = 2;
                }
                json_t* d = json_copy(full);
                json_object_update_new(d, json_pack("{s:i, s:s}", "rev", rev, "lastEditedBy", uid.c_str()));
                json_t* w = writeDoc("formulas/" + id, d, serverTime({"updatedAt"}), json_pack("{s:s}", "updateTime", when.c_str()));
                json_t* mask = json_array();
                for (const char* k : CONTENT) json_array_append_new(mask, json_string(k));
                for (const char* k : {"public", "publicVisibility", "rev", "lastEditedBy"}) json_array_append_new(mask, json_string(k));
                json_object_set_new(w, "updateMask", json_pack("{s:o}", "fieldPaths", mask));
                json_array_append_new(writes, w);
                json_array_append_new(writes, revisionWrite(id, rev, mine, diffSummary(theirs, mine), uid, name));
                ok = commit(writes, r) || fail(r, "Upload failed");
            }
            json_decref(theirsFull);
            json_decref(theirs);
            json_decref(cur);
        } else if (r.status == 404 || r.status == 403) {
            // Deleted elsewhere (the rules answer 403 for a missing formula). Keep this version as a new one.
            Book::setFlag(full, "public", false);
            ok = create(copyId, full);
            if (ok) conflicts++;
        } else fail(r, "Upload failed");
    }

    if (ok) json_array_append_new(done, json_pack("{s:s, s:O?, s:i, s:O}", "_id", id.c_str(), "_edit", json_object_get(f, "_edit"), "_rev", rev, "_base", full));
    json_decref(full);
    json_decref(mine);
    json_decref(r.body);
    return ok;
}

bool Cloud::erase(const std::string& id) {
    Reply r;
    const std::string doc = DB + "/formulas/" + id;
    // History & notes first: their rules look at the formula to see who may delete them.
    for (const char* sub : {"revisions", "notes"}) {
        for (int guard = 0; guard < 50; guard++) {
            request(r, "GET", URL_FIRESTORE "/v1/" + doc + "/" + sub + "?pageSize=100&mask.fieldPaths=__name__", nullptr, "", true);
            if (r.status == 403) break;                 // the formula is already gone
            if (r.status != 200) { fail(r, "Delete failed"); json_decref(r.body); return false; }
            json_t* writes = json_array();
            size_t i; json_t* d;
            json_array_foreach(json_object_get(r.body, "documents"), i, d)
                json_array_append_new(writes, json_pack("{s:O}", "delete", json_object_get(d, "name")));
            if (!json_array_size(writes)) { json_decref(writes); break; }
            if (!commit(writes, r)) { fail(r, "Delete failed"); json_decref(r.body); return false; }
        }
    }
    request(r, "DELETE", URL_FIRESTORE "/v1/" + doc, nullptr, "", true);
    bool ok = r.status == 200 || r.status == 404 || r.status == 403 || fail(r, "Delete failed");
    json_decref(r.body);
    return ok;
}

json_t* Cloud::download() {
    Reply r;
    json_t* q = json_pack("{s:{s:[{s:s}], s:{s:{s:{s:s}, s:s, s:{s:s}}}}}", "structuredQuery",
        "from", "collectionId", "formulas",
        "where", "fieldFilter", "field", "fieldPath", "uid", "op", "EQUAL", "value", "stringValue", uid.c_str());
    char* data = json_dumps(q, 0);
    request(r, "POST", URL_FIRESTORE "/v1/" + DB + ":runQuery", "application/json", data, true);
    free(data);
    json_decref(q);
    json_t* list = nullptr;
    if (r.status == 200 && json_is_array(r.body)) {
        std::multimap<std::string, json_t*> byDate;
        size_t i; json_t* row;
        json_array_foreach(r.body, i, row) {
            json_t* d = json_object_get(row, "document");
            if (!d) continue;
            json_t* f = fromFields(json_object_get(d, "fields"));
            json_t* base = withPublishing(snapshotOf(f), f);
            std::string path = Book::text(d, "name"), when = Book::text(f, "updatedAt");
            json_t* o = json_copy(base);                // only what the app edits; the rest stays on the server
            json_object_set_new(o, "composition", json_deep_copy(json_object_get(base, "composition")));
            Book::setText(o, "_id", path.substr(path.rfind('/') + 1));
            json_object_set_new(o, "_rev", json_integer(json_integer_value(json_object_get(f, "rev"))));
            json_object_set_new(o, "_base", base);
            json_object_set_new(o, "_editors", json_integer(json_array_size(json_object_get(f, "editors"))));
            byDate.insert({when, o});
            json_decref(f);
        }
        list = json_array();
        for (auto it = byDate.rbegin(); it != byDate.rend(); ++it) json_array_append_new(list, it->second);
    } else fail(r, "Download failed");
    json_decref(r.body);
    return list;
}

json_t* Cloud::sync(json_t* job) {
    json_t *uploaded = json_array(), *deleted = json_array(), *formulas = nullptr;
    conflicts = 0;
    error.clear();
    std::string problem;
    if (freshToken()) {
        size_t i; json_t* x;
        json_array_foreach(json_object_get(job, "delete"), i, x) {
            if (erase(json_string_value(x))) json_array_append(deleted, x);
            else { problem = error; break; }
        }
        if (problem.empty()) json_array_foreach(json_object_get(job, "upload"), i, x)
            if (!upload(x, uploaded)) { problem = error; if (problem.find("internet") != std::string::npos) break; }
        // Download even after a failed upload, unless the network itself is gone
        if (problem.find("internet") == std::string::npos) formulas = download();
        if (!problem.empty()) error = problem;
    }
    json_t* out = json_pack("{s:o, s:o}", "uploaded", uploaded, "deleted", deleted);
    if (formulas) json_object_set_new(out, "formulas", formulas);
    return out;
}
