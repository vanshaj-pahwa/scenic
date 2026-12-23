import React from 'react';

import './movie-card.scss';

import { Link } from 'react-router-dom';

// For the .btn styles used by the play icon below.
import '../button/Button';
import PosterHost from '../poster-actions/PosterHost';

import { category } from '../../api/tmdbApi';
import apiConfig from '../../api/apiConfig';
import { detailPath } from '../../utils/slug';

const MovieCard = props => {

    const item = props.item;

    // Prefer per-item media_type when present (used by mixed lists like
    // Hidden Gems, Trending All). Fall back to the row's category prop.
    const resolvedCategory = item.media_type
        ? (item.media_type === 'tv' ? category.tv : category.movie)
        : category[props.category];

    const link = detailPath(resolvedCategory, item.id, item.title || item.name);

    const posterPath = item.poster_path || item.backdrop_path;
    const bg = posterPath ? apiConfig.w500Image(posterPath) : null;

    // The save and watched buttons live in PosterHost, beside the link
    // rather than inside it.
    return (
        <PosterHost
            item={item}
            mediaType={resolvedCategory}
            className={`movie-card-wrap${props.highlight ? ' movie-card-wrap--fresh' : ''}`}
            onHide={props.onHide}
        >
        <Link to={link} className="movie-card-link">
            <div
                className={`movie-card${bg ? '' : ' movie-card--no-poster'}`}
                style={bg ? { backgroundImage: `url(${bg})` } : undefined}
            >
                {!bg && (
                    <span className="movie-card__placeholder">
                        {item.title || item.name}
                    </span>
                )}
                {/* Decorative: the whole card is the link, so this is not a button. */}
                <span className="btn" aria-hidden="true">
                    <i className="bx bx-play"></i>
                </span>
                {item.media_type && (
                    <span className={`movie-card__media-badge movie-card__media-badge--${item.media_type}`}>
                        {item.media_type === 'tv' ? 'Series' : 'Movie'}
                    </span>
                )}
                <div className="movie-card__info">
                    <div className="movie-card__rating">
                        <i className="bx bxs-star"></i>
                        <span>{item.vote_average?.toFixed(1) || 'N/A'}</span>
                    </div>
                </div>
            </div>
            <div className="movie-card__title">
                <h3>{item.title || item.name}</h3>
                {props.reason ? (
                    // Why this title was picked, from the engine's score.
                    <p className="movie-card__reason" title={props.reason}>
                        {props.reason}
                    </p>
                ) : props.subtitleOverride ? (
                    <p className="movie-card__year movie-card__year--accent">
                        {props.subtitleOverride}
                    </p>
                ) : (
                    <p className="movie-card__year">
                        {new Date(item.release_date || item.first_air_date).getFullYear() || 'TBA'}
                    </p>
                )}
            </div>
        </Link>
        </PosterHost>
    );
}

export default MovieCard;
