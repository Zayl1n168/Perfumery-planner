// Where the app connects. These values are public: the website sends them to every visitor.
// The Google client secret is NOT here; the build reads it from GOOGLE_CLIENT_SECRET.
#pragma once
#define FIREBASE_PROJECT "perfumery-planner"
#define FIREBASE_KEY     "AIzaSyAe2qcNrIGYBh8VW_rp8ASRi1G6tkqUZMA"
#define GOOGLE_CLIENT_ID "117069368025-h4sujibqs3q5ij7vs0f3dc71oap1i33f.apps.googleusercontent.com"

#ifdef TEST_SERVER   // e.g. http://127.0.0.1 : local Firebase emulators instead of the real thing
#define URL_GOOGLE    TEST_SERVER ":9100"
#define URL_IDENTITY  TEST_SERVER ":9099/identitytoolkit.googleapis.com"
#define URL_TOKEN     TEST_SERVER ":9099/securetoken.googleapis.com"
#define URL_FIRESTORE TEST_SERVER ":8080"
#else
#define URL_GOOGLE    "https://oauth2.googleapis.com"
#define URL_IDENTITY  "https://identitytoolkit.googleapis.com"
#define URL_TOKEN     "https://securetoken.googleapis.com"
#define URL_FIRESTORE "https://firestore.googleapis.com"
#endif
