package fr.aurora.telephone;

import android.app.job.JobParameters;
import android.app.job.JobService;

/** One of the transfers {@link Films} asks Android for. It starts the app when it is closed. */
public final class FilmTransfer extends JobService {

    @Override
    public boolean onStartJob(JobParameters job) {
        Films films = films();
        if (job.getJobId() == Films.WAKE) {
            films.rescue(() -> jobFinished(job, false));
            return true;
        }
        setNotification(job, Films.CARD, films.card(), JOB_END_NOTIFICATION_POLICY_REMOVE);
        films.goesBy(job.getNetwork());
        films.start(job.getJobId(), () -> jobFinished(job, false));
        return true;
    }

    /** @return true: started again as soon as it may be. */
    @Override
    public boolean onStopJob(JobParameters job) {
        films().stop(job.getJobId());
        return true;
    }

    /** Without this one, Android stops the transfer when its network changes. */
    @Override
    public void onNetworkChanged(JobParameters job) {
        films().goesBy(job.getNetwork());
    }

    private Films films() {
        return ((ShellApp) getApplication()).films();
    }
}
