# CalorieSnap
Monorepo: `server/` (Node API) and `app/` (Expo React Native: iOS + Android).

## Run backend
cd server && cp .env.example .env  # fill in secrets
npm install && npm start

## Run app
cd app && npm install
# set EXPO_PUBLIC_API_URL in app/.env (your deployed server URL)
npx expo start

## Ship to stores
npm i -g eas-cli && eas login
eas build:configure
eas build --platform all --profile production
eas submit --platform ios      # needs Apple Developer account ($99/yr)
eas submit --platform android  # needs Google Play Console ($25 once)

Before submitting: replace bundle IDs in app.json, add icon/splash, host a privacy policy URL,
fill App Store privacy "nutrition labels" and Play "Data safety", and add in-app account deletion
(endpoint DELETE /me is included).
