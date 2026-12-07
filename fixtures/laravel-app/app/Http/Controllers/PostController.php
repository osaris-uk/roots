<?php

namespace App\Http\Controllers;

use App\Models\Comment;
use App\Models\Post;
use Inertia\Inertia;

class PostController extends Controller
{
    public function index()
    {
        return Inertia::render('Posts/Index');
    }

    public function show(Post $post)
    {
        return Inertia::render('Posts/Show', ['post' => $post]);
    }

    public function comment(Post $post, Comment $comment)
    {
        return Inertia::render('Posts/Show', ['post' => $post, 'comment' => $comment]);
    }
}
