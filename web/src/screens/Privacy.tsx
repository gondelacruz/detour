import { useNavigate } from 'react-router-dom';
import { IconBack } from '../components/Icons';

/** How Detour uses people's information, in plain words. Keep it true to what the code does when that changes. */
export default function Privacy() {
  const navigate = useNavigate();
  return (
    <div className="screen scroll">
      <div className="screen-top">
        <div className="row" style={{ gap: 12 }}>
          <button className="round" aria-label="Back" onClick={() => (history.length > 1 ? navigate(-1) : navigate('/board'))}><IconBack /></button>
          <h1>Your information</h1>
        </div>
      </div>
      <article className="pad privacy">
        <p className="lead">Detour is a small app in testing, made for friends and their friends. This is what it keeps and why, in plain words.</p>

        <h2>What Detour keeps</h2>
        <ul>
          <li><b>Your account:</b> your name, email and password. The password is stored only as a scrambled hash that can't be read back.</li>
          <li><b>Your trips:</b> everything you put in them: places, dates, plans, bookings, expenses, files you add.</li>
          <li><b>Your details and your travellers&rsquo;:</b> home city, phone, passports and visas you add, so Detour can check visas and
            show flights from the right airports. Add only people who are happy for you to.</li>
          <li><b>What you tell us</b> with &ldquo;Tell us&rdquo;, and short reports of errors the app hits on your device (the error and the
            page, nothing you typed), so problems can be fixed.</li>
        </ul>
        <p>Without an account, trips stay only in this browser. With one, they are also kept on Detour&rsquo;s server so your other devices
          see them. A trip you share can be seen and changed by the people you invite.</p>

        <h2>Who else sees some of it</h2>
        <p>To do its job, Detour sends parts of what you ask to these services, and nothing more than the answer needs:</p>
        <ul>
          <li><b>Anthropic (Claude)</b> writes the AI answers: it gets the words you type and the trip details the answer needs (places, dates,
            who&rsquo;s going).</li>
          <li><b>Google Flights, through SerpApi,</b> for live prices: routes and dates only.</li>
          <li><b>OpenStreetMap</b> to find places you type, and <b>Wikipedia</b>, OpenFreeMap and Esri for pictures and maps, which your browser
            loads from them directly.</li>
          <li>An email service (Brevo or Resend) sends password resets and the reminders you turn on.</li>
          <li>The app runs on Render, and its database on Neon.</li>
        </ul>
        <p>There are no ads and no tracking, and your information is never sold. The only cookie is the one that keeps you signed in.</p>

        <h2>Taking it back</h2>
        <p>Account &rsaquo; Delete account removes your account, trips and travellers from the server for good. What you sent with &ldquo;Tell
          us&rdquo; stays, without your name on it. Questions, or want something removed? Use &ldquo;Tell us&rdquo; in Account.</p>
      </article>
    </div>
  );
}
