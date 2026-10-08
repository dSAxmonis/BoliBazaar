const passport = require('passport');
const GoogleStrategy = require('passport-google-oauth20').Strategy;
const prisma = require('./prismaClient');
const sendEmail = require('../utils/sendEmail');

const clientID = process.env.GOOGLE_CLIENT_ID;
const clientSecret = process.env.GOOGLE_CLIENT_SECRET;

//helper for extracting name
function extractName(profile) {
  const nameParts = profile.displayName ? profile.displayName.split(" ") : ["Google", "User"];
  return {
    firstName: nameParts[0] || "Google",
    lastName: nameParts.slice(1).join(" ") || "User"
  };
}


 //Helper to get user profile image from Google photos or return Dicebear initials fallback.
 
function getProfilePhoto(profile, firstName, lastName) {
  if (profile.photos && profile.photos[0] && profile.photos[0].value) {
    return profile.photos[0].value;
  }
  return `https://api.dicebear.com/8.x/initials/svg?seed=${firstName} ${lastName}`;
}


// handles account retrieval, linking, and creation for Google OAuth users.
async function findOrCreateGoogleUser(profile) {
  const email = profile.emails && profile.emails[0] ? profile.emails[0].value : null;
  if (!email) {
    throw new Error("Email not provided by Google");
  }

  const { firstName, lastName } = extractName(profile);
  const profilePhotoUrl = getProfilePhoto(profile, firstName, lastName);

  // Scenario 1: User already registered with this Google Account before
  let user = await prisma.user.findUnique({ where: { uid: profile.id } });
  if (user) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        firstName,
        lastName,
        imageUrl: profilePhotoUrl,
        imagePublicId: null
      }
    });
    return user;
  }

  // Scenario 2: User exists with this email address => link Google profile to existing local account
  user = await prisma.user.findUnique({ where: { email } });
  if (user) {
    user = await prisma.user.update({
      where: { id: user.id },
      data: {
        uid: profile.id,
        imageUrl: profilePhotoUrl,
        imagePublicId: null
      }
    });
    return user;
  }

  // Scenario 3: Brand new user creation
  user = await prisma.user.create({
    data: {
      uid: profile.id,
      firstName,
      lastName,
      email,
      imageUrl: profilePhotoUrl,
      imagePublicId: null
    }
  });

  // Async welcome email trigger
  try {
    const subject = "Welcome to BoliBazaar!";
    const emailHtml = `<h1>Welcome to BoliBazaar, ${firstName}!</h1><p>Your account has been created successfully using Google Sign-In.</p>`;
    await sendEmail(email, subject, emailHtml);
  } catch (mailError) {
    console.error("Welcome email failed to send:", mailError);
  }

  return user;
}


if (!clientID || !clientSecret) {
  console.warn("WARNING: GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET not defined in environment variables. Google Authentication will be disabled.");
} else {
  passport.use(
    new GoogleStrategy(
      {
        clientID: clientID,
        clientSecret: clientSecret,
        callbackURL: '/api/v1/auth/google/callback',
        proxy: true,
      },
      async (accessToken, refreshToken, profile, done) => {
        try {
          const user = await findOrCreateGoogleUser(profile);
          return done(null, user);
        } catch (err) {
          return done(err, null);
        }
      }
    )
  );
}

passport.serializeUser((user, done) => done(null, user));
passport.deserializeUser((obj, done) => done(null, obj));

module.exports = passport;
