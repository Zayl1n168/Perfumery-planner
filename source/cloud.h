// Talks to Google sign-in and Firestore over HTTPS. Every call blocks, so the app
// runs them on a second thread. Nothing in here touches the screen or the Book.
#pragma once
#include <jansson.h>
#include <string>

struct DeviceCode { std::string device, user, url; int interval = 5, expires = 0; };

class Cloud {
public:
    explicit Cloud(const std::string& folder) : sessionFile(folder + "/session.json") {}
    ~Cloud();

    static bool configured();       // was this build given its Google client secret?
    bool signedIn() const { return !refresh.empty(); }
    void loadSession();
    void signOut();

    enum Poll { WAITING, DONE, FAILED };
    bool startSignIn(DeviceCode& code);
    Poll pollSignIn(DeviceCode& code);

    // Uploads the job's formulas, does its deletions, then downloads everything.
    // Always returns what it managed; error is empty if all of it worked.
    json_t* sync(json_t* job);

    std::string uid, name, error;
    bool expired = false;           // the saved sign-in no longer works
    volatile bool cancel = false;   // set to stop a call that is in progress (when quitting)
    int  conflicts = 0;             // formulas saved as copies by the last sync

private:
    struct Reply { long status = 0; json_t* body = nullptr; std::string code; };
    void   request(Reply& r, const char* method, const std::string& url, const char* type, const std::string& data, bool auth);
    bool   freshToken();
    bool   upload(json_t* formula, json_t* done);
    bool   erase(const std::string& id);
    bool   commit(json_t* writes, Reply& r);
    json_t* download();
    bool   fail(const Reply& r, const char* what);
    std::string escape(const std::string& s);
    void   saveSession();

    void* curl = nullptr;
    std::string sessionFile, refresh, token;
    unsigned long long tokenUntil = 0;
};
